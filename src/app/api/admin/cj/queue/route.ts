import { NextResponse } from "next/server";
import { z } from "zod";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { cjOperationsBlocked } from "@/lib/cj/control";
import { enqueueCjJob, type CjJobType } from "@/lib/cj/jobs";
import { cjLog } from "@/lib/cj/log";
import { runCjQueueNow } from "@/lib/cj/runtime";
import { prisma } from "@/lib/prisma";

export const maxDuration = 60;

const ACTIONS: Record<string, { type: CjJobType; key: string; label: string } | null> = {
  run: null,
  "sync-orders": { type: "SYNC_OPEN_ORDERS", key: "sync-open-orders", label: "order status & tracking sync" },
  "sync-stock": { type: "SYNC_STOCK", key: "sync-all:stock", label: "inventory sync (all products)" },
  "sync-prices": { type: "SYNC_PRICE", key: "sync-all:price", label: "price sync (all products)" },
  "sync-details": { type: "SYNC_DETAILS", key: "sync-all:details", label: "product details sync (all products)" },
  "refresh-token": { type: "REFRESH_TOKEN", key: "refresh-token", label: "token refresh" }
};
const schema = z.object({ action: z.enum(["run", "sync-orders", "sync-stock", "sync-prices", "sync-details", "refresh-token", "retry-failed-orders", "retry-dead-jobs"]) }).strict();

/** Manual controls: queue routine work and/or run the queue for up to ~45 s. */
export async function POST(request: Request) {
  const guard = await guardCjAdmin(request, "queue", { limit: 300 });
  if ("response" in guard) return guard.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid queue action." }, { status: 400 });
  const actorId = guard.session.user.id;
  const action = parsed.data.action;
  let queued = 0;
  if (action === "retry-failed-orders") {
    const rows = await prisma.cjOrder.findMany({ where: { status: "NEEDS_ATTENTION", cjOrderId: null, order: { paymentStatus: "PAID" } }, select: { id: true } });
    for (const row of rows) {
      await prisma.cjOrder.update({ where: { id: row.id }, data: { status: "QUEUED", attentionReason: null } });
      await prisma.cjJob.updateMany({ where: { dedupeKey: `create-order:${row.id}`, status: { in: ["DEAD", "FAILED"] } }, data: { status: "CANCELLED", finishedAt: new Date() } });
      if (await enqueueCjJob(prisma, "CREATE_ORDER", { payload: { cjOrderRowId: row.id }, dedupeKey: `create-order:${row.id}` })) queued += 1;
    }
    const synced = await prisma.cjOrder.findMany({ where: { status: { in: ["NEEDS_ATTENTION", "PAY_UNCONFIRMED"] }, cjOrderId: { not: null } }, select: { id: true } });
    for (const row of synced) if (await enqueueCjJob(prisma, "SYNC_ORDER", { payload: { cjOrderRowId: row.id }, dedupeKey: `sync-order:${row.id}` })) queued += 1;
  } else if (action === "retry-dead-jobs") {
    const dead = await prisma.cjJob.findMany({ where: { status: "DEAD" }, select: { id: true, dedupeKey: true } });
    for (const job of dead) {
      const open = job.dedupeKey ? await prisma.cjJob.count({ where: { dedupeKey: job.dedupeKey, status: { in: ["PENDING", "RUNNING"] } } }) : 0;
      if (open) await prisma.cjJob.update({ where: { id: job.id }, data: { status: "CANCELLED", finishedAt: new Date() } });
      else { await prisma.cjJob.update({ where: { id: job.id }, data: { status: "PENDING", attempts: 0, runAt: new Date(), lastError: null, finishedAt: null } }); queued += 1; }
    }
  } else if (ACTIONS[action]) {
    const spec = ACTIONS[action]!;
    if (await enqueueCjJob(prisma, spec.type, { dedupeKey: spec.key })) queued += 1;
  }
  if (action !== "run") await cjLog("AUDIT", "INFO", `Manual control: ${action} (${queued} job(s) queued).`, { actorId });
  const blocked = await cjOperationsBlocked(prisma);
  if (blocked) return NextResponse.json({ ok: true, queued, worker: null, warning: `${blocked} Jobs stay queued until CJ is running again.` });
  const worker = await runCjQueueNow({ budgetMs: 45_000 });
  return NextResponse.json({ ok: true, queued, worker });
}
