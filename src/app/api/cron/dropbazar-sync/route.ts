import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";
import { runDropbazarSync } from "@/lib/dropbazar/runtime";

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

/** DropBazar BD scheduled sync (Vercel cron, CRON_SECRET): forward queued orders, poll order status, refresh stock/prices, auto-import. */
export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    await recordCronRejected("dropbazar-sync");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  try {
    const result = await runDropbazarSync({ budgetMs: 240_000 });
    await recordCronRun("dropbazar-sync", startedAt);
    return NextResponse.json(result);
  } catch (error) {
    await recordCronRun("dropbazar-sync", startedAt, error);
    console.error("[dropbazar] Scheduled sync failed.", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "DropBazar scheduled sync failed." }, { status: 500 });
  }
}
