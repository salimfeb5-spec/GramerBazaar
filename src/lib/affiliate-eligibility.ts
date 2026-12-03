import { Prisma, type PrismaClient } from "@prisma/client";
import { noOpenOrLostPayPalDispute } from "@/lib/payment-dispute-filters";

export async function affiliateOrderClearRows(transaction: Prisma.TransactionClient, orderItemId: string, now: Date) {
  return transaction.$queryRaw<Array<{ id: string; orderNumber: string }>>(Prisma.sql`
    SELECT o."id", o."orderNumber"
    FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
    WHERE i."id" = ${orderItemId}
      AND o."paymentStatus"::text = 'PAID'
      AND o."status"::text IN ('PAYOUT_READY', 'PAID_OUT', 'COMPLETED')
      AND o."deliveryAcceptedAt" IS NOT NULL
      AND o."returnWindowEndsAt" IS NOT NULL
      AND o."returnWindowEndsAt" <= ${now}
      AND o."deliveryAcceptedAt" <= ${new Date(now.getTime() - 7 * 86400000)}
      AND NOT EXISTS (
        SELECT 1 FROM "StripeChargeDispute" d
        WHERE d."orderId" = o."id" AND d."status" IN
          ('needs_response', 'under_review', 'warning_needs_response', 'warning_under_review', 'lost')
      )
      AND NOT EXISTS (
        SELECT 1 FROM "PayPalDispute" p
        WHERE p."orderId" = o."id" AND (p."status" <> 'RESOLVED' OR p."outcome" IN ('RESOLVED_BUYER_FAVOUR', 'ACCEPTED'))
      )
      AND NOT EXISTS (
        SELECT 1 FROM "ReturnCase" c
        WHERE c."orderId" = o."id" AND (
          c."status"::text NOT IN ('RETURN_REJECTED', 'REPLACEMENT_REJECTED', 'RETURN_CLOSED', 'REPLACEMENT_CLOSED', 'REFUNDED')
          OR EXISTS (SELECT 1 FROM "StripeRefundRecord" r WHERE r."caseId" = c."id" AND r."status" IN ('requested', 'pending', 'processing', 'requires_action'))
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM "DeliveryDispute" d
        WHERE d."orderId" = o."id" AND (
          d."status"::text IN ('OPEN', 'MANUAL_REVIEW', 'UNDER_REVIEW', 'REFUND_APPROVED', 'CARRIER_LOSS')
          OR EXISTS (SELECT 1 FROM "DeliveryDisputeRefund" r WHERE r."disputeId" = d."id" AND r."status" IN ('requested', 'pending', 'processing', 'requires_action'))
        )
      )
  `);
}

export async function approveAffiliateEarning(transaction: Prisma.TransactionClient, earningId: string, now: Date) {
  const reference = await transaction.affiliateEarning.findUnique({
    where: { id: earningId },
    select: { orderItemId: true }
  });
  if (!reference) throw new Error("Affiliate earning was not found.");
  await transaction.$queryRaw`SELECT "id" FROM "OrderItem" WHERE "id" = ${reference.orderItemId} FOR UPDATE`;
  await transaction.$queryRaw`SELECT "id" FROM "AffiliateEarning" WHERE "id" = ${earningId} FOR UPDATE`;
  const earning = await transaction.affiliateEarning.findUniqueOrThrow({ where: { id: earningId } });
  if (earning.status !== "PENDING") return false;

  const eligible = await affiliateOrderClearRows(transaction, reference.orderItemId, now);
  if (eligible.length !== 1) return false;
  const amount = earning.amount.sub(earning.reversedAmount);
  if (!amount.greaterThan(0)) throw new Error("Pending affiliate earning has no remaining balance.");
  const wallet = await transaction.affiliateWallet.updateMany({
    where: { affiliateId: earning.affiliateId, pendingBalance: { gte: amount } },
    data: { pendingBalance: { decrement: amount }, approvedBalance: { increment: amount } }
  });
  if (wallet.count !== 1) throw new Error("Affiliate wallet does not cover the earning being approved.");
  const updated = await transaction.affiliateEarning.updateMany({
    where: { id: earning.id, status: "PENDING", reversedAmount: earning.reversedAmount },
    data: { status: "APPROVED" }
  });
  if (updated.count !== 1) throw new Error("Affiliate earning changed during approval.");
  await transaction.affiliateEarningEntry.create({
    data: { earningId: earning.id, type: "APPROVAL", amount, idempotencyKey: `affiliate-approval-${earning.id}` }
  });
  await transaction.notification.create({
    data: {
      userId: earning.affiliateId,
      orderId: eligible[0].id,
      href: "/affiliate",
      title: "Affiliate earning approved",
      message: `Your affiliate earning for order ${eligible[0].orderNumber} passed the delivery hold. It is now eligible for the next affiliate payout.`
    },
    select: { id: true }
  });
  return true;
}

export async function processAffiliateApprovals(client: PrismaClient, now = new Date()) {
  const candidates = await client.affiliateEarning.findMany({
    where: { status: "PENDING", orderItem: { order: {
      paymentStatus: "PAID",
      status: { in: ["PAYOUT_READY", "PAID_OUT", "COMPLETED"] },
      deliveryAcceptedAt: { lte: new Date(now.getTime() - 7 * 86400000) },
      returnWindowEndsAt: { lte: now },
      stripeDisputes: { none: { status: { in: ["needs_response", "under_review", "warning_needs_response", "warning_under_review", "lost"] } } },
      paypalDisputes: noOpenOrLostPayPalDispute,
      returnCases: { none: { OR: [
        { status: { notIn: ["RETURN_REJECTED", "REPLACEMENT_REJECTED", "RETURN_CLOSED", "REPLACEMENT_CLOSED", "REFUNDED"] } },
        { refunds: { some: { status: { in: ["requested", "pending", "processing", "requires_action"] } } } }
      ] } },
      deliveryDisputes: { none: { OR: [
        { status: { in: ["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW", "REFUND_APPROVED", "CARRIER_LOSS"] } },
        { refundRecord: { is: { status: { in: ["requested", "pending", "processing", "requires_action"] } } } }
      ] } }
    } } },
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 100
  });
  let approved = 0;
  for (const candidate of candidates) {
    if (await client.$transaction((transaction) => approveAffiliateEarning(transaction, candidate.id, now))) approved++;
  }
  return { checked: candidates.length, approved };
}
