import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";
import { raBlocked, raCall, raErrorText, raEvent } from "@/lib/resellapi/runtime";
import { runRaSync } from "@/lib/resellapi/sync";

export const maxDuration = 300;

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization") ?? "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!secret || !supplied) return false;
  const expected = Buffer.from(secret);
  const given = Buffer.from(supplied);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * ResellAPI scheduled sync (Vercel cron every 30 minutes, CRON_SECRET). At most 6 API calls per run, through the
 * shared per-minute limiter: price & stock changes hourly, imported products every 12 hours, catalog copy daily.
 * Product data only: never sends orders, never deletes products, never changes store ownership or locked prices.
 */
export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    await recordCronRejected("resellapi-sync");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  const blocked = await raBlocked(prisma).catch(() => "Database not ready.");
  if (blocked) {
    await recordCronRun("resellapi-sync", startedAt);
    return NextResponse.json({ ran: false, reason: blocked });
  }
  try {
    const result = await runRaSync({ db: prisma, call: raCall(prisma, { maxWaitMs: 70_000 }) });
    if (result.stopped) await raEvent(prisma, { type: "SYNC", ok: false, message: `Scheduled sync stopped, nothing changed: ${result.stopped}` });
    await recordCronRun("resellapi-sync", startedAt);
    return NextResponse.json({ ran: true, ...result });
  } catch (error) {
    await recordCronRun("resellapi-sync", startedAt, error);
    await raEvent(prisma, { type: "SYNC", ok: false, message: `Scheduled sync failed: ${raErrorText(error)}` });
    return NextResponse.json({ error: "ResellAPI scheduled sync failed." }, { status: 500 });
  }
}
