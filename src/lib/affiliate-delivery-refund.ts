import { Prisma } from "@prisma/client";
import { reverseAffiliateEarning } from "@/lib/affiliate-refund";

export async function prepareAffiliateDeliveryRefund(transaction: Prisma.TransactionClient, orderId: string, disputeId: string) {
  await transaction.$queryRaw`SELECT "id" FROM "OrderItem" WHERE "orderId" = ${orderId} ORDER BY "id" FOR UPDATE`;
  const earnings = await transaction.affiliateEarning.findMany({
    where: { orderItem: { orderId } },
    select: { id: true, amount: true, reversedAmount: true }
  });
  if (!earnings.length) return earnings;
  const chargeDispute = await transaction.stripeChargeDispute.findFirst({
    where: { orderId, status: { notIn: ["won", "warning_closed"] } },
    select: { id: true }
  });
  const chargeReversal = await transaction.affiliateEarningEntry.findFirst({
    where: { earningId: { in: earnings.map((earning) => earning.id) }, idempotencyKey: { startsWith: "affiliate-refund-charge-dispute-" } },
    select: { id: true }
  });
  if (chargeDispute || chargeReversal) throw new Error("A Stripe charge dispute exists for this order; administrator reconciliation is required before issuing a refund.");
  const priorRefund = await transaction.stripeRefundRecord.findFirst({
    where: { case: { orderId }, status: { in: ["requested", "pending", "processing", "requires_action", "succeeded"] } },
    select: { id: true }
  });
  const priorDisputeRefund = await transaction.deliveryDisputeRefund.findFirst({
    where: { disputeId: { not: disputeId }, dispute: { orderId }, status: { in: ["requested", "pending", "processing", "requires_action", "succeeded"] } },
    select: { id: true }
  });
  if (priorRefund || priorDisputeRefund) throw new Error("Existing refunds require administrator reconciliation before a full delivery-dispute refund.");
  if (earnings.some((earning) => earning.reversedAmount.greaterThan(0))) {
    throw new Error("Previously reversed affiliate earnings require administrator reconciliation.");
  }
  return earnings;
}

export async function settleAffiliateDeliveryRefund(transaction: Prisma.TransactionClient, refundId: string) {
  const allocations = await transaction.deliveryDisputeAffiliateAllocation.findMany({
    where: { refundId },
    select: { amount: true, earning: { select: { orderItemId: true } } },
    orderBy: { earning: { orderItemId: "asc" } }
  });
  for (const allocation of allocations) {
    await reverseAffiliateEarning(transaction, allocation.earning.orderItemId, `delivery-${refundId}-${allocation.earning.orderItemId}`, allocation.amount);
  }
}
