import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { processMarketingCartQueue } from "@/lib/marketing-cart-processor";
import { runDueCampaigns } from "@/lib/marketing-campaigns";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";

export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") ?? "";
  const expected = secret ? Buffer.from(`Bearer ${secret}`) : Buffer.alloc(0);
  const actual = Buffer.from(supplied);
  if (!secret || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    await recordCronRejected("marketing");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  try {
    // Abandoned cart reminders (24 h / 7 d / 14 d), then scheduled email / push campaigns.
    const carts = await processMarketingCartQueue();
    const campaigns = await runDueCampaigns();
    await recordCronRun("marketing", startedAt);
    return NextResponse.json({ carts, campaigns });
  } catch (error) {
    console.error("Marketing cron processing failed.", error);
    await recordCronRun("marketing", startedAt, error);
    return NextResponse.json({ error: "Marketing processing failed." }, { status: 500 });
  }
}
