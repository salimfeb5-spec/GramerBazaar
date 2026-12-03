import { Prisma } from "@prisma/client";

export async function reverseAffiliateEarning(
  transaction: Prisma.TransactionClient,
  orderItemId: string,
  refundId: string,
  amount: Prisma.Decimal
) {
  if (amount.isNegative()) throw new Error("Affiliate refund reversal cannot be negative.");
  if (amount.isZero()) return;
  await transaction.$queryRaw`SELECT "id" FROM "AffiliateEarning" WHERE "orderItemId" = ${orderItemId} FOR UPDATE`;
  const earning = await transaction.affiliateEarning.findUnique({ where: { orderItemId } });
  if (!earning) throw new Error("Affiliate earning is missing for the refund reversal.");
  const key = `affiliate-refund-${refundId}`;
  const existing = await transaction.affiliateEarningEntry.findUnique({ where: { idempotencyKey: key } });
  if (existing) {
    if (existing.earningId !== earning.id || !existing.amount.equals(amount.negated()) || existing.type !== "REVERSAL") {
      throw new Error("Affiliate refund reversal does not match the existing ledger entry.");
    }
    return;
  }
  const remaining = earning.amount.sub(earning.reversedAmount);
  if (amount.greaterThan(remaining)) throw new Error("Affiliate refund exceeds the remaining earning.");
  if (!["PENDING", "APPROVED", "PROCESSING", "PAID"].includes(earning.status)) {
    throw new Error("Affiliate earning is not in a reversible state.");
  }

  if (earning.status === "PAID" || earning.status === "PROCESSING") {
    await transaction.affiliateWallet.update({
      where: { affiliateId: earning.affiliateId },
      data: { recoveryBalance: { increment: amount } }
    });
  } else {
    const balance = earning.status === "PENDING" ? "pendingBalance" : "approvedBalance";
    const updated = await transaction.affiliateWallet.updateMany({
      where: { affiliateId: earning.affiliateId, [balance]: { gte: amount } },
      data: { [balance]: { decrement: amount } }
    });
    if (updated.count !== 1) throw new Error("Affiliate wallet does not cover the refund reversal.");
  }
  await transaction.affiliateEarning.update({
    where: { id: earning.id },
    data: {
      reversedAmount: { increment: amount },
      ...(amount.equals(remaining) && earning.status !== "PROCESSING" ? { status: "REVERSED" } : {})
    }
  });
  await transaction.affiliateEarningEntry.create({
    data: { earningId: earning.id, type: "REVERSAL", amount: amount.negated(), idempotencyKey: key }
  });
}
