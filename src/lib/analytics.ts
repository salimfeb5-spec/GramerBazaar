/**
 * First-party analytics stored in the GramerBazaar database (no Google Analytics / Facebook Pixel).
 *
 * Browser id: cookie "mub_vid" (random UUID, set only when analytics is not declined).
 * Visit: a new one starts after 30 minutes of inactivity or when the visitor arrives from a new
 * campaign link / external site. Each visit keeps its traffic source, landing page and conversions.
 * Events: PAGE_VIEW, PRODUCT_VIEW, ADD_TO_CART, CHECKOUT_STARTED, ORDER_COMPLETED.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const VISIT_TIMEOUT_MS = 30 * 60 * 1000;

export const ANALYTICS_EVENT_TYPES = ["PAGE_VIEW", "PRODUCT_VIEW", "ADD_TO_CART", "CHECKOUT_STARTED", "ORDER_COMPLETED"] as const;
export type AnalyticsEventType = (typeof ANALYTICS_EVENT_TYPES)[number];

export const TRAFFIC_SOURCES = ["FACEBOOK", "INSTAGRAM", "TIKTOK", "YOUTUBE", "X", "WHATSAPP", "MESSENGER", "PINTEREST", "LINKEDIN", "REDDIT", "GOOGLE", "BING", "OTHER_SEARCH", "EMAIL", "PUSH", "AFFILIATE", "REFERRAL", "DIRECT"] as const;
export type TrafficSource = (typeof TRAFFIC_SOURCES)[number];

export const trafficSourceLabels: Record<TrafficSource, string> = {
  FACEBOOK: "Facebook", INSTAGRAM: "Instagram", TIKTOK: "TikTok", YOUTUBE: "YouTube", X: "X / Twitter",
  WHATSAPP: "WhatsApp", MESSENGER: "Messenger", PINTEREST: "Pinterest", LINKEDIN: "LinkedIn", REDDIT: "Reddit",
  GOOGLE: "Google Search", BING: "Bing", OTHER_SEARCH: "Other search", EMAIL: "Email", PUSH: "Push notification",
  AFFILIATE: "Affiliate link", REFERRAL: "Other websites", DIRECT: "Direct"
};

const hostSources: Array<[RegExp, TrafficSource, string]> = [
  [/(^|\.)messenger\.com$|(^|\.)m\.me$/, "MESSENGER", "social"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|fb\.watch)$/, "FACEBOOK", "social"],
  [/(^|\.)instagram\.com$/, "INSTAGRAM", "social"],
  [/(^|\.)tiktok\.com$/, "TIKTOK", "social"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "YOUTUBE", "social"],
  [/(^|\.)(twitter\.com|x\.com|t\.co)$/, "X", "social"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "WHATSAPP", "social"],
  [/(^|\.)pinterest\.[a-z.]+$|(^|\.)pin\.it$/, "PINTEREST", "social"],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, "LINKEDIN", "social"],
  [/(^|\.)reddit\.com$/, "REDDIT", "social"],
  [/(^|\.)google\.[a-z.]+$/, "GOOGLE", "search"],
  [/(^|\.)bing\.com$/, "BING", "search"],
  [/(^|\.)(duckduckgo\.com|search\.yahoo\.com|yandex\.[a-z]+|baidu\.com|ecosia\.org|search\.brave\.com)$/, "OTHER_SEARCH", "search"],
  [/(^|\.)(mail\.google\.com|outlook\.live\.com|mail\.yahoo\.com)$/, "EMAIL", "email"]
];

const utmSources: Record<string, TrafficSource> = {
  facebook: "FACEBOOK", fb: "FACEBOOK", meta: "FACEBOOK", instagram: "INSTAGRAM", ig: "INSTAGRAM", tiktok: "TIKTOK", tt: "TIKTOK",
  youtube: "YOUTUBE", yt: "YOUTUBE", twitter: "X", x: "X", whatsapp: "WHATSAPP", wa: "WHATSAPP", messenger: "MESSENGER",
  pinterest: "PINTEREST", linkedin: "LINKEDIN", reddit: "REDDIT", google: "GOOGLE", bing: "BING", email: "EMAIL",
  newsletter: "EMAIL", push: "PUSH", affiliate: "AFFILIATE"
};

export type SourceInput = {
  referrer?: string | null;
  siteHost?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  fbclid?: boolean;
  gclid?: boolean;
  ttclid?: boolean;
  affiliate?: boolean;
};

export type ClassifiedSource = { source: TrafficSource; medium: string; campaign: string | null; referrerHost: string | null; explicit: boolean };

/** Where did this arrival come from? UTM tags win, then click ids, then the referring site. */
export function classifySource(input: SourceInput): ClassifiedSource {
  let referrerHost: string | null = null;
  try {
    referrerHost = input.referrer ? new URL(input.referrer).hostname.toLowerCase().replace(/^www\./, "") : null;
  } catch {
    referrerHost = null;
  }
  const siteHost = input.siteHost?.toLowerCase().replace(/^www\./, "") ?? null;
  if (referrerHost && siteHost && (referrerHost === siteHost || referrerHost.endsWith(`.${siteHost}`))) referrerHost = null;
  const campaign = input.utmCampaign?.trim().slice(0, 120) || null;
  const utm = input.utmSource?.trim().toLowerCase();
  if (utm) {
    const mapped = utmSources[utm] ?? hostSources.find(([pattern]) => pattern.test(utm))?.[1] ?? "REFERRAL";
    const medium = input.utmMedium?.trim().toLowerCase().slice(0, 40) || (mapped === "EMAIL" ? "email" : mapped === "GOOGLE" || mapped === "BING" ? "search" : "social");
    return { source: mapped, medium, campaign, referrerHost, explicit: true };
  }
  if (input.affiliate) return { source: "AFFILIATE", medium: "affiliate", campaign, referrerHost, explicit: true };
  if (input.fbclid) return { source: referrerHost && /instagram/.test(referrerHost) ? "INSTAGRAM" : "FACEBOOK", medium: "social", campaign, referrerHost, explicit: true };
  if (input.ttclid) return { source: "TIKTOK", medium: "paid", campaign, referrerHost, explicit: true };
  if (input.gclid) return { source: "GOOGLE", medium: "paid", campaign, referrerHost, explicit: true };
  if (referrerHost) {
    const match = hostSources.find(([pattern]) => pattern.test(referrerHost ?? ""));
    if (match) return { source: match[1], medium: match[2], campaign, referrerHost, explicit: true };
    if (/android-app:\/\/com\.(facebook|instagram|whatsapp)/.test(input.referrer ?? "")) {
      const app = /instagram/.test(input.referrer ?? "") ? "INSTAGRAM" : /whatsapp/.test(input.referrer ?? "") ? "WHATSAPP" : "FACEBOOK";
      return { source: app, medium: "social", campaign, referrerHost, explicit: true };
    }
    return { source: "REFERRAL", medium: "referral", campaign, referrerHost, explicit: true };
  }
  return { source: "DIRECT", medium: "direct", campaign, referrerHost: null, explicit: false };
}

export function isVisitorId(value: string | null | undefined): value is string {
  return Boolean(value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value));
}

export type TrackInput = {
  visitorId: string;
  type: AnalyticsEventType;
  path: string;
  productId?: string | null;
  userId?: string | null;
  source: ClassifiedSource;
};

/** Record one event; creates / extends the visitor and visit. Returns whether this is a returning visitor's new visit. */
export async function recordAnalyticsEvent(input: TrackInput) {
  const now = new Date();
  let vendorId: string | null = null;
  let productId: string | null = null;
  let value: Prisma.Decimal | null = null;
  if (input.productId && (input.type === "PRODUCT_VIEW" || input.type === "ADD_TO_CART")) {
    const product = await prisma.product.findUnique({ where: { id: input.productId }, select: { id: true, vendorId: true, price: true } });
    if (product) {
      productId = product.id;
      vendorId = product.vendorId;
      value = product.price;
    }
  }
  return prisma.$transaction(async (transaction) => {
    const visitor = await transaction.analyticsVisitor.upsert({
      where: { id: input.visitorId },
      create: { id: input.visitorId, userId: input.userId ?? null, firstSource: input.source.source, lastSource: input.source.source, landingPage: input.path },
      update: { lastSeenAt: now, ...(input.userId ? { userId: input.userId } : {}) }
    });
    const current = await transaction.analyticsVisit.findFirst({
      where: { visitorId: input.visitorId, lastActivityAt: { gt: new Date(now.getTime() - VISIT_TIMEOUT_MS) } },
      orderBy: { lastActivityAt: "desc" }
    });
    const startNew = !current || (input.source.explicit && current.source !== input.source.source);
    const visit = startNew
      ? await transaction.analyticsVisit.create({
        data: {
          visitorId: input.visitorId, userId: input.userId ?? null, source: input.source.source, medium: input.source.medium,
          campaign: input.source.campaign, referrerHost: input.source.referrerHost, landingPage: input.path,
          pageViews: input.type === "PAGE_VIEW" ? 1 : 0
        }
      })
      : await transaction.analyticsVisit.update({
        where: { id: current.id },
        data: { lastActivityAt: now, ...(input.type === "PAGE_VIEW" ? { pageViews: { increment: 1 } } : {}), ...(input.userId && !current.userId ? { userId: input.userId } : {}) }
      });
    await transaction.analyticsVisitor.update({
      where: { id: input.visitorId },
      data: {
        ...(startNew ? { visitCount: { increment: 1 }, lastSource: visit.source } : {}),
        ...(input.type === "PAGE_VIEW" ? { pageViews: { increment: 1 } } : {}),
        ...(input.type === "PRODUCT_VIEW" && productId ? { lastProductId: productId, lastProductViewedAt: now } : {})
      }
    });
    await transaction.analyticsEvent.create({
      data: { visitorId: input.visitorId, visitId: visit.id, userId: input.userId ?? null, type: input.type, path: input.path.slice(0, 300), productId, vendorId, value, source: visit.source }
    });
    return { visitId: visit.id, returning: startNew && visitor.visitCount >= 1 };
  });
}

/** Latest visit of this browser (for attributing an order placed now). */
export async function currentVisitFor(visitorId: string | null | undefined) {
  if (!isVisitorId(visitorId)) return null;
  return prisma.analyticsVisit.findFirst({ where: { visitorId }, orderBy: { lastActivityAt: "desc" }, select: { id: true, visitorId: true } });
}

/** Called once an order is paid (or placed, for cash on delivery). Idempotent per order. */
export async function recordOrderConversion(orderId: string) {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, userId: true, total: true, analyticsVisitorId: true, analyticsVisitId: true, items: { select: { productId: true, vendorId: true } } }
    });
    if (!order) return;
    const visitorId = isVisitorId(order.analyticsVisitorId) ? order.analyticsVisitorId : null;
    const existing = await prisma.analyticsEvent.findFirst({ where: { orderId, type: "ORDER_COMPLETED" }, select: { id: true } });
    if (existing) return;
    const visit = order.analyticsVisitId ? await prisma.analyticsVisit.findUnique({ where: { id: order.analyticsVisitId } }) : null;
    await prisma.$transaction(async (transaction) => {
      await transaction.analyticsEvent.create({
        data: {
          visitorId: visitorId ?? `user:${order.userId}`, visitId: visit?.id ?? null, userId: order.userId, type: "ORDER_COMPLETED",
          orderId, value: order.total, source: visit?.source ?? null, vendorId: order.items[0]?.vendorId ?? null, productId: order.items[0]?.productId ?? null
        }
      });
      if (visit) {
        await transaction.analyticsVisit.update({ where: { id: visit.id }, data: { converted: true, orderCount: { increment: 1 }, revenue: { increment: order.total } } });
      }
      if (visitorId) {
        await transaction.analyticsVisitor.updateMany({ where: { id: visitorId }, data: { orders: { increment: 1 }, revenue: { increment: order.total }, userId: order.userId } });
      }
    });
  } catch (error) {
    console.error("Order conversion could not be recorded.", { orderId, error });
  }
}
