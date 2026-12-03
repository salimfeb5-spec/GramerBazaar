import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { rateLimitRequest } from "@/lib/api-security";
import { ANALYTICS_EVENT_TYPES, classifySource, isVisitorId, recordAnalyticsEvent } from "@/lib/analytics";
import { getSiteUrl } from "@/lib/site-url";

const schema = z.object({
  visitorId: z.string().refine(isVisitorId),
  type: z.enum(ANALYTICS_EVENT_TYPES).exclude(["ORDER_COMPLETED"]),
  path: z.string().min(1).max(300).startsWith("/"),
  productId: z.string().min(5).max(64).optional(),
  referrer: z.string().max(500).optional(),
  utmSource: z.string().max(80).optional(),
  utmMedium: z.string().max(80).optional(),
  utmCampaign: z.string().max(120).optional(),
  fbclid: z.boolean().optional(),
  gclid: z.boolean().optional(),
  ttclid: z.boolean().optional(),
  affiliate: z.boolean().optional()
}).strict();

/** First-party analytics events from the site (only sent when analytics cookies are not declined). */
export async function POST(request: Request) {
  const limited = await rateLimitRequest(request, { key: "analytics-event", limit: 240, windowMs: 60 * 1000 });
  if (limited) return NextResponse.json({ recorded: false }, { status: 202 });
  const origin = request.headers.get("origin");
  const site = getSiteUrl();
  const host = request.headers.get("host");
  if (origin && host && new URL(origin).host !== host && (!site || new URL(origin).origin !== new URL(site).origin)) {
    return NextResponse.json({ recorded: false }, { status: 403 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ recorded: false }, { status: 400 });
  if (request.headers.get("sec-gpc") === "1" || request.headers.get("dnt") === "1") return NextResponse.json({ recorded: false, optOut: true });
  try {
    const session = await auth();
    const userId = session?.user?.id && session.user.role !== "DISABLED" ? session.user.id : null;
    const source = classifySource({
      referrer: parsed.data.referrer, siteHost: host,
      utmSource: parsed.data.utmSource, utmMedium: parsed.data.utmMedium, utmCampaign: parsed.data.utmCampaign,
      fbclid: parsed.data.fbclid, gclid: parsed.data.gclid, ttclid: parsed.data.ttclid, affiliate: parsed.data.affiliate
    });
    const result = await recordAnalyticsEvent({ visitorId: parsed.data.visitorId, type: parsed.data.type, path: parsed.data.path.split("?")[0], productId: parsed.data.productId, userId, source });
    return NextResponse.json({ recorded: true, returning: result.returning });
  } catch (error) {
    console.error("Analytics event could not be recorded.", error);
    return NextResponse.json({ recorded: false }, { status: 202 });
  }
}
