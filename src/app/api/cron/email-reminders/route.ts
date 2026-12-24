import { NextResponse } from "next/server";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";
import { prisma } from "@/lib/prisma";
import { isAuthorizedCron } from "@/lib/social-admin-api";
import { runEmailReminders } from "@/lib/email-reminders";

// Each run sends for up to ~4 minutes, then stops; the next hourly run continues where this one left off.
export const maxDuration = 300;

/** Hourly job: email reminders every 3 days (Admin → Marketing → Email Reminders; OFF by default). */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    await recordCronRejected("email-reminders");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  try {
    const result = await runEmailReminders(prisma, { timeBudgetMs: 240_000 });
    await recordCronRun("email-reminders", startedAt);
    return NextResponse.json(result);
  } catch (error) {
    console.error("Email reminder cron failed.", error instanceof Error ? error.message : "unexpected error");
    await recordCronRun("email-reminders", startedAt, error);
    return NextResponse.json({ error: "Email reminders failed." }, { status: 500 });
  }
}
