import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";
import { runCjScheduledSync } from "@/lib/cj/runtime";
import { cjDisabledByEnv } from "@/lib/cj/service";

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
 * CJ scheduled sync (Vercel cron, CRON_SECRET). Daily on Vercel Hobby; may also be called hourly by an
 * external scheduler with the same Bearer secret. Never pays CJ.
 */
export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    await recordCronRejected("cj-sync");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  if (cjDisabledByEnv()) {
    await recordCronRun("cj-sync", startedAt);
    return NextResponse.json({ skipped: "CJ_INTEGRATION_ENABLED=false" });
  }
  try {
    const result = await runCjScheduledSync({ budgetMs: 240_000 });
    await recordCronRun("cj-sync", startedAt);
    return NextResponse.json(result);
  } catch (error) {
    await recordCronRun("cj-sync", startedAt, error);
    console.error("CJ scheduled sync failed.", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "CJ scheduled sync failed." }, { status: 500 });
  }
}
