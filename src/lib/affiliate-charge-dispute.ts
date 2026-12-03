import { Prisma, type PrismaClient } from "@prisma/client";
import { reverseAffiliateEarning } from "@/lib/affiliate-refund";

function cents(value: Prisma.Decimal) {
  const scaled = value.mul(100);
  if (!scaled.isInteger() || !Number.isSafeInteger(scaled.toNumber()) || scaled.isNegative()) {
    throw new Error("Affiliate dispute reconciliation requires nonnegative integer cents.");
  }
  return BigInt(scaled.toFixed(0));
}

export async function reconcileLostAffiliateDispute(client: PrismaClient, stripeDisputeId: string) {
  return client.$transaction(async (transaction) => {
    const reference = await transaction.stripeChargeDispute.findUnique({
      where: { stripeDisputeId },
      select: { orderId: true }
    });
    if (!reference?.orderId) throw new Error("Lost Stripe dispute has no matching order; administrator reconciliation is required.");
    await transaction.$queryRaw`SELECT "id" FROM "OrderItem" WHERE "orderId" = ${reference.orderId} ORDER BY "id" FOR UPDATE`;
    const dispute = await transaction.stripeChargeDispute.findUniqueOrThrow({
      where: { stripeDisputeId },
      select: { id: true, orderId: true, amount: true, currency: true, status: true, order: { select: { total: true, currency: true, affiliateAccountingEnabled: true } } }
    });
    if (dispute.orderId !== reference.orderId || dispute.status !== "lost" || !dispute.order) {
      throw new Error("Stripe dispute changed during affiliate reconciliation.");
    }
    if (!dispute.order.affiliateAccountingEnabled) return 0;
    const earnings = await transaction.affiliateEarning.findMany({
      where: { orderItem: { orderId: reference.orderId } },
      select: { id: true, orderItemId: true, amount: true, reversedAmount: true },
      orderBy: { orderItemId: "asc" }
    });
    if (!earnings.length) return 0;
    if (dispute.currency.toUpperCase() !== dispute.order.currency.toUpperCase()) {
      throw new Error("Stripe dispute currency differs from the order currency.");
    }
    const total = cents(dispute.order.total);
    const disputed = cents(dispute.amount);
    if (total === 0n || disputed === 0n || disputed > total) {
      throw new Error("Stripe dispute amount does not reconcile with the order.");
    }
    const [returnRefund, deliveryRefund, otherDispute] = await Promise.all([
      transaction.stripeRefundRecord.findFirst({
        where: { case: { orderId: reference.orderId }, status: { in: ["requested", "pending", "processing", "requires_action", "succeeded"] } },
        select: { id: true }
      }),
      transaction.deliveryDisputeRefund.findFirst({
        where: { dispute: { orderId: reference.orderId }, status: { in: ["requested", "pending", "processing", "requires_action", "succeeded"] } },
        select: { id: true }
      }),
      transaction.stripeChargeDispute.findFirst({
        where: { orderId: reference.orderId, id: { not: dispute.id }, status: { notIn: ["won", "warning_closed"] } },
        select: { id: true }
      })
    ]);
    if (returnRefund || deliveryRefund || otherDispute) {
      throw new Error("Overlapping refunds or charge disputes require administrator reconciliation.");
    }

    const shares = earnings.map((earning) => {
      const numerator = cents(earning.amount) * disputed;
      return { earning, amount: numerator / total, remainder: numerator % total };
    });
    const earningTotal = shares.reduce((sum, share) => sum + cents(share.earning.amount), 0n);
    if (earningTotal > total) throw new Error("Affiliate earnings exceed the order total.");
    const numerator = earningTotal * disputed;
    const roundedTotal = (numerator * 2n + total) / (total * 2n);
    let extra = roundedTotal - shares.reduce((sum, share) => sum + share.amount, 0n);
    const ranked = [...shares].sort((a, b) => a.remainder === b.remainder
      ? a.earning.orderItemId.localeCompare(b.earning.orderItemId)
      : a.remainder > b.remainder ? -1 : 1);
    for (const share of ranked) {
      if (extra === 0n) break;
      share.amount += 1n;
      extra -= 1n;
    }
    if (extra !== 0n || roundedTotal > disputed) throw new Error("Affiliate dispute shares cannot be reconciled.");
    for (const share of shares) {
      const key = `affiliate-refund-charge-dispute-${stripeDisputeId}-${share.earning.orderItemId}`;
      const previous = await transaction.affiliateEarningEntry.findUnique({ where: { idempotencyKey: key } });
      if (previous && (previous.earningId !== share.earning.id || previous.type !== "REVERSAL" ||
          !previous.amount.equals(new Prisma.Decimal(share.amount.toString()).div(-100)))) {
        throw new Error("Existing affiliate dispute reversal does not match the Stripe dispute.");
      }
      if (!share.earning.reversedAmount.equals(previous ? previous.amount.negated() : 0)) {
        throw new Error("Previously reversed affiliate earnings require administrator reconciliation.");
      }
      if (share.amount > 0n) {
        await reverseAffiliateEarning(transaction, share.earning.orderItemId,
          `charge-dispute-${stripeDisputeId}-${share.earning.orderItemId}`,
          new Prisma.Decimal(share.amount.toString()).div(100));
      }
    }
    return shares.filter((share) => share.amount > 0n).length;
  });
}
