import { NextResponse } from "next/server";
import { rateLimitRequest } from "@/lib/api-security";
import { feedFormats, type FeedFormat } from "@/lib/google-merchant";
import { loadMerchantSettings, prismaBatchFetcher, prismaMerchantStore, recordFeedFetch, streamMerchantFeed } from "@/lib/google-merchant-feed";
import { prisma } from "@/lib/prisma";
import { siteUrl } from "@/lib/seo";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const contentTypes: Record<FeedFormat, string> = {
  xml: "application/xml; charset=utf-8",
  json: "application/json; charset=utf-8",
  csv: "text/csv; charset=utf-8"
};

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const format = /^products\.(xml|json|csv)$/.exec(file)?.[1] as FeedFormat | undefined;
  if (!format || !feedFormats.includes(format)) return NextResponse.json({ error: "Unknown feed." }, { status: 404 });
  const limited = await rateLimitRequest(request, { key: "merchant-feed", limit: 60, windowMs: 60 * 1000 });
  if (limited) return limited;
  try {
    const settings = await loadMerchantSettings(prisma);
    if (!settings.feedEnabled) return NextResponse.json({ error: "The product feed is disabled." }, { status: 404 });
    const vendor = new URL(request.url).searchParams.get("vendor")?.slice(0, 100) || undefined;
    await recordFeedFetch(prismaMerchantStore(prisma)).catch((error) => console.error("Could not record feed fetch.", error));
    const body = streamMerchantFeed(format, prismaBatchFetcher(prisma, "feed", vendor), { baseUrl: siteUrl(), settings });
    return new Response(body, {
      headers: {
        "Content-Type": contentTypes[format],
        "Cache-Control": "public, s-maxage=900, stale-while-revalidate=3600",
        "X-Robots-Tag": "noindex"
      }
    });
  } catch (error) {
    console.error("Merchant feed generation failed.", error);
    return NextResponse.json({ error: "The product feed is temporarily unavailable." }, { status: 503 });
  }
}
