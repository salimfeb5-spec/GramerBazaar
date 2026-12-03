/** Admin analytics queries over first-party AnalyticsVisit / AnalyticsEvent / AnalyticsVisitor data. */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { trafficSourceLabels, type TrafficSource } from "@/lib/analytics";

export const RANGES = { today: "Today", "7d": "7 days", "30d": "30 days", "90d": "90 days" } as const;
export type RangeKey = keyof typeof RANGES;

export function rangeStart(range: RangeKey, now = new Date()) {
  if (range === "today") {
    const start = new Date(now);
    start.setUTCHours(0, 0, 0, 0);
    return start;
  }
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

export function parseRange(value: string | undefined): RangeKey {
  return value && value in RANGES ? value as RangeKey : "7d";
}

export function sourceLabel(source: string | null | undefined) {
  return source && source in trafficSourceLabels ? trafficSourceLabels[source as TrafficSource] : source ?? "Unknown";
}

const n = (value: bigint | number | null | undefined) => Number(value ?? 0);

export async function analyticsSummary(start: Date) {
  const [visits] = await prisma.$queryRaw<Array<{ visits: bigint; visitors: bigint; converted: bigint }>>`
    SELECT count(*) AS visits, count(DISTINCT "visitorId") AS visitors, count(*) FILTER (WHERE "converted") AS converted
    FROM "AnalyticsVisit" WHERE "startedAt" >= ${start}`;
  const [events] = await prisma.$queryRaw<Array<{ pageViews: bigint; productViews: bigint; productsViewed: bigint; addToCart: bigint; checkoutStarted: bigint; orders: bigint; revenue: Prisma.Decimal | null }>>`
    SELECT count(*) FILTER (WHERE "type" = 'PAGE_VIEW') AS "pageViews",
      count(*) FILTER (WHERE "type" = 'PRODUCT_VIEW') AS "productViews",
      count(DISTINCT "productId") FILTER (WHERE "type" = 'PRODUCT_VIEW') AS "productsViewed",
      count(*) FILTER (WHERE "type" = 'ADD_TO_CART') AS "addToCart",
      count(*) FILTER (WHERE "type" = 'CHECKOUT_STARTED') AS "checkoutStarted",
      count(*) FILTER (WHERE "type" = 'ORDER_COMPLETED') AS "orders",
      sum("value") FILTER (WHERE "type" = 'ORDER_COMPLETED') AS "revenue"
    FROM "AnalyticsEvent" WHERE "createdAt" >= ${start}`;
  const [returning] = await prisma.$queryRaw<Array<{ returning: bigint }>>`
    SELECT count(DISTINCT v."visitorId") AS returning FROM "AnalyticsVisit" v
    JOIN "AnalyticsVisitor" r ON r."id" = v."visitorId"
    WHERE v."startedAt" >= ${start} AND r."firstSeenAt" < ${start}`;
  const visitors = n(visits?.visitors);
  const orders = n(events?.orders);
  return {
    visits: n(visits?.visits),
    visitors,
    returningVisitors: n(returning?.returning),
    pageViews: n(events?.pageViews),
    productViews: n(events?.productViews),
    productsViewed: n(events?.productsViewed),
    addToCart: n(events?.addToCart),
    checkoutStarted: n(events?.checkoutStarted),
    orders,
    revenue: Number(events?.revenue ?? 0),
    conversionRate: visitors ? orders / visitors : 0
  };
}

/** Per day (or per hour for "today") series for charts. */
export async function analyticsSeries(start: Date, hourly: boolean) {
  const bucket = hourly ? Prisma.sql`date_trunc('hour', "createdAt")` : Prisma.sql`date_trunc('day', "createdAt")`;
  const rows = await prisma.$queryRaw<Array<{ bucket: Date; pageViews: bigint; visitors: bigint; orders: bigint; addToCart: bigint }>>`
    SELECT ${bucket} AS bucket,
      count(*) FILTER (WHERE "type" = 'PAGE_VIEW') AS "pageViews",
      count(DISTINCT "visitorId") AS visitors,
      count(*) FILTER (WHERE "type" = 'ORDER_COMPLETED') AS orders,
      count(*) FILTER (WHERE "type" = 'ADD_TO_CART') AS "addToCart"
    FROM "AnalyticsEvent" WHERE "createdAt" >= ${start}
    GROUP BY 1 ORDER BY 1`;
  const step = hourly ? 3600_000 : 86400_000;
  const byTime = new Map(rows.map((row) => [row.bucket.getTime(), row]));
  const points: Array<{ label: string; pageViews: number; visitors: number; orders: number; addToCart: number }> = [];
  const end = Date.now();
  for (let time = start.getTime(); time <= end; time += step) {
    const row = byTime.get(time);
    const date = new Date(time);
    points.push({
      label: hourly ? `${String(date.getUTCHours()).padStart(2, "0")}:00` : `${date.getUTCMonth() + 1}/${date.getUTCDate()}`,
      pageViews: n(row?.pageViews), visitors: n(row?.visitors), orders: n(row?.orders), addToCart: n(row?.addToCart)
    });
  }
  return points;
}

export async function trafficSources(start: Date) {
  const rows = await prisma.$queryRaw<Array<{ source: string; visits: bigint; visitors: bigint; orders: bigint; revenue: Prisma.Decimal | null }>>`
    SELECT "source", count(*) AS visits, count(DISTINCT "visitorId") AS visitors, sum("orderCount") AS orders, sum("revenue") AS revenue
    FROM "AnalyticsVisit" WHERE "startedAt" >= ${start}
    GROUP BY "source" ORDER BY count(*) DESC`;
  return rows.map((row) => ({ source: row.source, label: sourceLabel(row.source), clicks: n(row.visits), visitors: n(row.visitors), orders: n(row.orders), revenue: Number(row.revenue ?? 0) }));
}

export async function campaignsAndLandingPages(start: Date) {
  const [campaigns, landing] = await Promise.all([
    prisma.$queryRaw<Array<{ source: string; campaign: string; visits: bigint; orders: bigint; revenue: Prisma.Decimal | null }>>`
      SELECT "source", "campaign", count(*) AS visits, sum("orderCount") AS orders, sum("revenue") AS revenue
      FROM "AnalyticsVisit" WHERE "startedAt" >= ${start} AND "campaign" IS NOT NULL
      GROUP BY 1, 2 ORDER BY count(*) DESC LIMIT 30`,
    prisma.$queryRaw<Array<{ landingPage: string; visits: bigint; orders: bigint }>>`
      SELECT "landingPage", count(*) AS visits, sum("orderCount") AS orders
      FROM "AnalyticsVisit" WHERE "startedAt" >= ${start} AND "source" <> 'DIRECT'
      GROUP BY 1 ORDER BY count(*) DESC LIMIT 20`
  ]);
  return {
    campaigns: campaigns.map((row) => ({ source: sourceLabel(row.source), campaign: row.campaign, visits: n(row.visits), orders: n(row.orders), revenue: Number(row.revenue ?? 0) })),
    landingPages: landing.map((row) => ({ landingPage: row.landingPage, visits: n(row.visits), orders: n(row.orders) }))
  };
}

export async function topProductsAndVendors(start: Date) {
  const [products, vendors] = await Promise.all([
    prisma.$queryRaw<Array<{ productId: string; name: string; views: bigint; carts: bigint }>>`
      SELECT e."productId", p."name", count(*) FILTER (WHERE e."type" = 'PRODUCT_VIEW') AS views, count(*) FILTER (WHERE e."type" = 'ADD_TO_CART') AS carts
      FROM "AnalyticsEvent" e JOIN "Product" p ON p."id" = e."productId"
      WHERE e."createdAt" >= ${start} AND e."type" IN ('PRODUCT_VIEW', 'ADD_TO_CART')
      GROUP BY 1, 2 ORDER BY views DESC LIMIT 10`,
    prisma.$queryRaw<Array<{ vendorId: string; name: string; views: bigint; orders: bigint; revenue: Prisma.Decimal | null }>>`
      SELECT v."id" AS "vendorId", v."name",
        (SELECT count(*) FROM "AnalyticsEvent" e WHERE e."vendorId" = v."id" AND e."type" = 'PRODUCT_VIEW' AND e."createdAt" >= ${start}) AS views,
        (SELECT count(DISTINCT i."orderId") FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId" WHERE i."vendorId" = v."id" AND o."paymentStatus" = 'PAID' AND o."createdAt" >= ${start}) AS orders,
        (SELECT sum(i."unitPrice" * i."quantity") FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId" WHERE i."vendorId" = v."id" AND o."paymentStatus" = 'PAID' AND o."createdAt" >= ${start}) AS revenue
      FROM "Vendor" v WHERE v."isApproved" = true
      ORDER BY revenue DESC NULLS LAST, views DESC LIMIT 10`
  ]);
  return {
    products: products.map((row) => ({ productId: row.productId, name: row.name, views: n(row.views), carts: n(row.carts) })),
    vendors: vendors.map((row) => ({ vendorId: row.vendorId, name: row.name, views: n(row.views), orders: n(row.orders), revenue: Number(row.revenue ?? 0) }))
  };
}

export async function recentConversions(start: Date) {
  const rows = await prisma.$queryRaw<Array<{ orderId: string; orderNumber: string; createdAt: Date; value: Prisma.Decimal | null; source: string | null; landingPage: string | null; visitorId: string }>>`
    SELECT e."orderId", o."orderNumber", e."createdAt", e."value", e."source", v."landingPage", e."visitorId"
    FROM "AnalyticsEvent" e JOIN "Order" o ON o."id" = e."orderId" LEFT JOIN "AnalyticsVisit" v ON v."id" = e."visitId"
    WHERE e."type" = 'ORDER_COMPLETED' AND e."createdAt" >= ${start}
    ORDER BY e."createdAt" DESC LIMIT 50`;
  return rows.map((row) => ({ ...row, value: Number(row.value ?? 0), sourceLabel: row.source ? sourceLabel(row.source) : "Not tracked" }));
}
