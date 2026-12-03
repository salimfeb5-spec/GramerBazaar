import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Client = Pick<Prisma.TransactionClient, "$executeRaw">;

export function vipGrantQuery(userId?: string) {
  return Prisma.sql`
    UPDATE "User" u SET "vipGrantedAt" = CURRENT_TIMESTAMP
    WHERE u."role" = 'CUSTOMER' AND u."vipGrantedAt" IS NULL
      AND (${userId ?? null}::text IS NULL OR u."id" = ${userId ?? null})
      AND (
        SELECT COUNT(*) FROM "Order" o
        WHERE o."userId" = u."id"
          AND o."paymentStatus" = 'PAID'
          AND o."status" IN ('DELIVERED', 'RETURN_WINDOW_ACTIVE', 'PAYOUT_READY', 'PAID_OUT', 'COMPLETED')
          AND NOT EXISTS (
            SELECT 1 FROM "ReturnCase" c JOIN "StripeRefundRecord" r ON r."caseId" = c."id"
            WHERE c."orderId" = o."id" AND r."status" = 'succeeded'
          )
          AND NOT EXISTS (
            SELECT 1 FROM "DeliveryDispute" d JOIN "DeliveryDisputeRefund" r ON r."disputeId" = d."id"
            WHERE d."orderId" = o."id" AND r."status" = 'succeeded'
          )
      ) >= 5
  `;
}

export async function grantEligibleVipCustomers(client: Client = prisma, userId?: string) {
  return client.$executeRaw(vipGrantQuery(userId));
}
