import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { loadMerchantSettings, prismaBatchFetcher, prismaMerchantStore, runMerchantRefresh } from "@/lib/google-merchant-feed";
import { prisma } from "@/lib/prisma";
import { siteUrl } from "@/lib/seo";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const expected = secret ? Buffer.from(`Bearer ${secret}`) : Buffer.alloc(0);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  if (!secret || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    await recordCronRejected("merchant-feed");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  try {
    const settings = await loadMerchantSettings(prisma);
    const result = await runMerchantRefresh({
      fetchBatch: prismaBatchFetcher(prisma, "all"),
      store: prismaMerchantStore(prisma),
      context: { baseUrl: siteUrl(), settings },
      restart: false,
      budgetMs: 45_000
    });
    await recordCronRun("merchant-feed", startedAt);
    return NextResponse.json({ status: result.status, processed: result.processed });
  } catch (error) {
    console.error("Merchant feed cron failed.", error);
    await recordCronRun("merchant-feed", startedAt, error);
    return NextResponse.json({ error: "Merchant feed refresh failed." }, { status: 500 });
  }
}
