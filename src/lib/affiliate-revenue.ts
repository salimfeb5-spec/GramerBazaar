import { Prisma, type PrismaClient } from "@prisma/client";

type SummaryRow = {
  currency: string;
  orders: bigint;
  items: bigint;
  gross: string;
};

export async function getAffiliateRevenueSummary(client: PrismaClient, affiliateId: string) {
  return client.$queryRaw<SummaryRow[]>(Prisma.sql`
    SELECT o."currency" AS currency, COUNT(DISTINCT o."id") AS orders,
      COALESCE(SUM(i."quantity"), 0)::bigint AS items,
      COALESCE(SUM(i."unitPrice" * i."quantity"), 0)::text AS gross
    FROM "AffiliateAttribution" a
    JOIN "OrderItem" i ON i."id" = a."orderItemId"
    JOIN "Order" o ON o."id" = i."orderId"
    WHERE a."affiliateId" = ${affiliateId}
      AND o."paymentStatus" IN ('PAID', 'REFUNDED')
    GROUP BY o."currency"
    ORDER BY o."currency"
  `);
}

export type AffiliateRevenueRow = {
  orderNumber: string;
  createdAt: Date;
  paymentStatus: string;
  productName: string;
  quantity: number;
  currency: string;
  unitPrice: string;
  gross: string;
};

export async function getAffiliateRevenueRows(client: PrismaClient, affiliateId: string, limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10001) {
    throw new Error("Invalid affiliate revenue report limit.");
  }
  return client.$queryRaw<AffiliateRevenueRow[]>(Prisma.sql`
    SELECT o."orderNumber", o."createdAt", o."paymentStatus"::text AS "paymentStatus",
      i."productName", i."quantity", o."currency",
      i."unitPrice"::text AS "unitPrice", (i."unitPrice" * i."quantity")::text AS gross
    FROM "AffiliateAttribution" a
    JOIN "OrderItem" i ON i."id" = a."orderItemId"
    JOIN "Order" o ON o."id" = i."orderId"
    WHERE a."affiliateId" = ${affiliateId}
      AND o."paymentStatus" IN ('PAID', 'REFUNDED')
    ORDER BY o."createdAt" DESC, i."id" DESC
    LIMIT ${limit}
  `);
}
