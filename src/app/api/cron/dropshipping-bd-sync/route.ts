import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";
import { cjTrackingEffects } from "@/lib/cj/runtime";
import { syncDsbdOrders } from "@/lib/dropshipping-bd/orders";
import { dsbdBlocked, dsbdCall, dsbdErrorText, dsbdEvent } from "@/lib/dropshipping-bd/runtime";
import { runDsbdSync } from "@/lib/dropshipping-bd/sync";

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
 * Dropshipping.com.bd scheduled sync (Vercel cron every 15 minutes, CRON_SECRET). At most 4 supplier
 * calls per run (the supplier allows 5 per minute): order status hourly, imported products every
 * 6 hours, cities weekly, catalog copy page by page. Never sends orders.
 */
export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    await recordCronRejected("dropshipping-bd-sync");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  const blocked = await dsbdBlocked(prisma).catch(() => "Database not ready.");
  if (blocked) {
    await recordCronRun("dropshipping-bd-sync", startedAt);
    return NextResponse.json({ ran: false, reason: blocked });
  }
  try {
    // The scheduled run may wait up to 70 s for the shared per-minute limit (admin clicks use it too).
    const call = dsbdCall(prisma, { maxWaitMs: 70_000 });
    const result = await runDsbdSync({ db: prisma, call, syncOrders: (maxCalls) => syncDsbdOrders({ db: prisma, call, tracking: cjTrackingEffects() }, maxCalls) });
    await recordCronRun("dropshipping-bd-sync", startedAt);
    return NextResponse.json({ ran: true, ...result });
  } catch (error) {
    await recordCronRun("dropshipping-bd-sync", startedAt, error);
    await dsbdEvent(prisma, { type: "SYNC", ok: false, message: `Scheduled sync failed: ${dsbdErrorText(error)}` });
    return NextResponse.json({ error: "Dropshipping.com.bd scheduled sync failed." }, { status: 500 });
  }
}
