/**
 * Marketing → Audience Manager. Segments are computed live from first-party data (only signed-in
 * customers have an email; anonymous visitors are counted but cannot be emailed).
 *
 *   VISITORS              customers who visited in the last 90 days
 *   PRODUCT_VIEWERS       viewed a product in the last 30 days, no order since
 *   CART_ABANDONERS       items in cart, no order since the cart last changed (older than 1 hour)
 *   CHECKOUT_ABANDONERS   opened checkout in the last 30 days, no order since
 *   PREVIOUS_BUYERS       at least one paid order
 *   WISHLIST_USERS        at least one wishlist item
 */
import { Prisma } from "@prisma/client";
import { toCsv } from "@/lib/tabular-export";
import { prisma } from "@/lib/prisma";

export const AUDIENCES = ["VISITORS", "PRODUCT_VIEWERS", "CART_ABANDONERS", "CHECKOUT_ABANDONERS", "PREVIOUS_BUYERS", "WISHLIST_USERS"] as const;
export type Audience = (typeof AUDIENCES)[number];

export const audienceLabels: Record<Audience, string> = {
  VISITORS: "Visitors (last 90 days)",
  PRODUCT_VIEWERS: "Product viewers (no purchase)",
  CART_ABANDONERS: "Cart abandoners",
  CHECKOUT_ABANDONERS: "Checkout abandoners",
  PREVIOUS_BUYERS: "Previous buyers",
  WISHLIST_USERS: "Wishlist users"
};

function segmentCondition(audience: Audience): Prisma.Sql {
  switch (audience) {
    case "VISITORS":
      return Prisma.sql`EXISTS (SELECT 1 FROM "AnalyticsVisitor" v WHERE v."userId" = u."id" AND v."lastSeenAt" > now() - interval '90 days')`;
    case "PRODUCT_VIEWERS":
      return Prisma.sql`EXISTS (SELECT 1 FROM "AnalyticsEvent" e WHERE e."userId" = u."id" AND e."type" = 'PRODUCT_VIEW' AND e."createdAt" > now() - interval '30 days'
        AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."userId" = u."id" AND o."paymentStatus" = 'PAID' AND o."createdAt" > e."createdAt"))`;
    case "CART_ABANDONERS":
      return Prisma.sql`EXISTS (SELECT 1 FROM "CartItem" c WHERE c."userId" = u."id")
        AND (SELECT max(c."updatedAt") FROM "CartItem" c WHERE c."userId" = u."id") < now() - interval '1 hour'
        AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."userId" = u."id" AND o."createdAt" > (SELECT max(c."updatedAt") FROM "CartItem" c WHERE c."userId" = u."id"))`;
    case "CHECKOUT_ABANDONERS":
      return Prisma.sql`EXISTS (SELECT 1 FROM "AnalyticsEvent" e WHERE e."userId" = u."id" AND e."type" = 'CHECKOUT_STARTED' AND e."createdAt" > now() - interval '30 days'
        AND e."createdAt" < now() - interval '1 hour'
        AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."userId" = u."id" AND o."paymentStatus" = 'PAID' AND o."createdAt" > e."createdAt" - interval '5 minutes'))`;
    case "PREVIOUS_BUYERS":
      return Prisma.sql`EXISTS (SELECT 1 FROM "Order" o WHERE o."userId" = u."id" AND o."paymentStatus" = 'PAID')`;
    case "WISHLIST_USERS":
      return Prisma.sql`EXISTS (SELECT 1 FROM "WishlistItem" w WHERE w."userId" = u."id")`;
  }
}

export type AudienceMember = {
  userId: string;
  email: string;
  name: string | null;
  marketingEmailsEnabled: boolean;
  lastVisit: Date | null;
  lastProductViewed: string | null;
  source: string | null;
  totalOrders: number;
  totalSpend: number;
};

/** Members of a segment (customers only), newest activity first. */
export async function audienceMembers(audience: Audience, options: { limit?: number; afterUserId?: string | null; marketableOnly?: boolean } = {}): Promise<AudienceMember[]> {
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 5000);
  const rows = await prisma.$queryRaw<Array<{ userId: string; email: string; name: string | null; marketingEmailsEnabled: boolean; lastVisit: Date | null; lastProductViewed: string | null; source: string | null; totalOrders: bigint; totalSpend: Prisma.Decimal | null }>>`
    SELECT u."id" AS "userId", u."email", u."name", u."marketingEmailsEnabled",
      (SELECT max(v."lastSeenAt") FROM "AnalyticsVisitor" v WHERE v."userId" = u."id") AS "lastVisit",
      (SELECT p."name" FROM "AnalyticsVisitor" v JOIN "Product" p ON p."id" = v."lastProductId" WHERE v."userId" = u."id" ORDER BY v."lastProductViewedAt" DESC NULLS LAST LIMIT 1) AS "lastProductViewed",
      (SELECT v."firstSource" FROM "AnalyticsVisitor" v WHERE v."userId" = u."id" ORDER BY v."firstSeenAt" ASC LIMIT 1) AS "source",
      (SELECT count(*) FROM "Order" o WHERE o."userId" = u."id" AND o."paymentStatus" = 'PAID') AS "totalOrders",
      (SELECT sum(o."total") FROM "Order" o WHERE o."userId" = u."id" AND o."paymentStatus" = 'PAID') AS "totalSpend"
    FROM "User" u
    WHERE u."role" = 'CUSTOMER' AND u."isActive" = true AND u."email" IS NOT NULL AND u."deletedAt" IS NULL
      ${options.marketableOnly ? Prisma.sql`AND u."marketingEmailsEnabled" = true AND u."emailVerified" IS NOT NULL` : Prisma.empty}
      ${options.afterUserId ? Prisma.sql`AND u."id" > ${options.afterUserId}` : Prisma.empty}
      AND ${segmentCondition(audience)}
    ORDER BY ${options.afterUserId !== undefined ? Prisma.sql`u."id" ASC` : Prisma.sql`"lastVisit" DESC NULLS LAST, u."id" ASC`}
    LIMIT ${limit}
  `;
  return rows.map((row) => ({ ...row, totalOrders: Number(row.totalOrders), totalSpend: Number(row.totalSpend ?? 0) }));
}

export async function audienceCounts() {
  const entries = await Promise.all(AUDIENCES.map(async (audience) => {
    const [row] = await prisma.$queryRaw<Array<{ total: bigint; marketable: bigint }>>`
      SELECT count(*) AS total, count(*) FILTER (WHERE u."marketingEmailsEnabled" = true AND u."emailVerified" IS NOT NULL) AS marketable
      FROM "User" u
      WHERE u."role" = 'CUSTOMER' AND u."isActive" = true AND u."email" IS NOT NULL AND u."deletedAt" IS NULL AND ${segmentCondition(audience)}
    `;
    return [audience, { total: Number(row?.total ?? 0), marketable: Number(row?.marketable ?? 0) }] as const;
  }));
  return Object.fromEntries(entries) as Record<Audience, { total: number; marketable: number }>;
}

/** CSV for spreadsheet apps; customer-entered text that starts like a formula is neutralised by toCsv. */
export function audienceCsv(members: AudienceMember[]) {
  const header = ["email", "name", "last_visit", "last_product_viewed", "source", "total_orders", "total_spend", "marketing_emails"];
  return toCsv(header, members.map((member) => [
    member.email, member.name ?? "", member.lastVisit, member.lastProductViewed ?? "", member.source ?? "",
    member.totalOrders, member.totalSpend.toFixed(2), member.marketingEmailsEnabled ? "subscribed" : "unsubscribed"
  ]));
}

/** Anonymous (not signed-in) browsers seen in the last 90 days. */
export function anonymousVisitorCount() {
  return prisma.analyticsVisitor.count({ where: { userId: null, lastSeenAt: { gt: new Date(Date.now() - 90 * 86400000) } } });
}
