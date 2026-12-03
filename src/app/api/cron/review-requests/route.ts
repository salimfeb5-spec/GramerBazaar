import { NextResponse } from "next/server";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";
import { prisma } from "@/lib/prisma";
import { runReviewRequests } from "@/lib/review-requests";
import { isAuthorizedCron } from "@/lib/social-admin-api";

export const maxDuration = 60;

/** Daily job: review request emails for orders delivered 1 / 3 / 7 days ago (Admin → Marketing → Review Requests). */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    await recordCronRejected("review-requests");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  try {
    const result = await runReviewRequests(prisma);
    await recordCronRun("review-requests", startedAt);
    return NextResponse.json(result);
  } catch (error) {
    console.error("Review request cron failed.", error instanceof Error ? error.message : "unexpected error");
    await recordCronRun("review-requests", startedAt, error);
    return NextResponse.json({ error: "Review requests failed." }, { status: 500 });
  }
}
