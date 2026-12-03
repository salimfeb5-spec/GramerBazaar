import { NextResponse } from "next/server";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";
import { prisma } from "@/lib/prisma";
import { isAuthorizedCron } from "@/lib/social-admin-api";
import { runVendorEngagement } from "@/lib/vendor-engagement";

export const maxDuration = 60;

/** Daily job: sends the weekly engagement email to vendors whose last one is 7+ days old. */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    await recordCronRejected("vendor-engagement");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  try {
    const result = await runVendorEngagement(prisma);
    await recordCronRun("vendor-engagement", startedAt);
    return NextResponse.json(result);
  } catch (error) {
    console.error("Vendor engagement cron failed.", error instanceof Error ? error.message : "unexpected error");
    await recordCronRun("vendor-engagement", startedAt, error);
    return NextResponse.json({ error: "Vendor engagement failed." }, { status: 500 });
  }
}
