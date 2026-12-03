import { Prisma } from "@prisma/client";
import { calculateAffiliateSaleAllocation } from "./affiliate-financial-allocation";
import { MARKET_CURRENCY } from "@/lib/market";

function cents(value: Prisma.Decimal) {
  const result = value.mul(100);
  if (!result.isInteger() || !Number.isSafeInteger(result.toNumber())) {
    throw new Error("Affiliate accounting requires safe integer cents.");
  }
  return result.toNumber();
}

export async function validateAffiliateOrderAllocations(transaction: Prisma.TransactionClient, orderId: string) {
  const items = await transaction.orderItem.findMany({
    where: { orderId, affiliateAttribution: { isNot: null }, vendorId: { not: null } },
    select: {
      unitPrice: true, quantity: true, vendorEarnings: true, marketplaceFee: true,
      affiliateAttribution: { select: { commissionPercent: true } }
    }
  });
  for (const item of items) {
    if (!item.affiliateAttribution) throw new Error("Affiliate attribution disappeared during validation.");
    calculateAffiliateSaleAllocation({
      saleCents: cents(item.unitPrice) * item.quantity,
      marketplaceCents: cents(item.marketplaceFee),
      vendorCents: cents(item.vendorEarnings),
      affiliateBasisPoints: cents(item.affiliateAttribution.commissionPercent),
      attributed: true,
      programEnabled: true
    });
  }
}

export async function accrueAffiliateOrder(transaction: Prisma.TransactionClient, orderId: string) {
  const items = await transaction.orderItem.findMany({
    where: { orderId, affiliateAttribution: { isNot: null }, vendorId: { not: null } },
    select: { id: true },
    orderBy: { id: "asc" }
  });
  for (const item of items) await accrueAffiliateEarning(transaction, item.id);
  return items.length;
}

export async function accrueAffiliateEarning(transaction: Prisma.TransactionClient, orderItemId: string) {
  await transaction.$queryRaw`SELECT "id" FROM "OrderItem" WHERE "id" = ${orderItemId} FOR UPDATE`;
  const existing = await transaction.affiliateEarning.findUnique({ where: { orderItemId } });
  if (existing) return existing;
  const item = await transaction.orderItem.findUnique({
    where: { id: orderItemId },
    select: {
      id: true, orderId: true, unitPrice: true, quantity: true, vendorId: true, vendorEarnings: true, marketplaceFee: true,
      order: { select: { paymentStatus: true, currency: true } },
      affiliateAttribution: { select: { affiliateId: true, commissionPercent: true } }
    }
  });
  if (!item) throw new Error("Order item not found for affiliate accrual.");
  if (item.order.paymentStatus !== "PAID") throw new Error("Affiliate accrual requires a paid order.");
  if (item.order.currency !== MARKET_CURRENCY) throw new Error(`Affiliate accrual currently requires a ${MARKET_CURRENCY} order.`);
  if (!item.vendorId || !item.affiliateAttribution) return null;
  const [payout, ledger] = await Promise.all([
    transaction.vendorPayout.findFirst({ where: { orderId: item.orderId }, select: { id: true } }),
    transaction.financialLedgerEntry.findFirst({ where: { orderId: item.orderId }, select: { id: true } })
  ]);
  if (payout || ledger) throw new Error("Order financial processing has already started; affiliate accrual requires reconciliation.");
  const allocation = calculateAffiliateSaleAllocation({
    saleCents: cents(item.unitPrice) * item.quantity,
    marketplaceCents: cents(item.marketplaceFee),
    vendorCents: cents(item.vendorEarnings),
    affiliateBasisPoints: cents(item.affiliateAttribution.commissionPercent),
    attributed: true,
    programEnabled: true
  });
  if (allocation.affiliate === 0) return null;
  const amount = new Prisma.Decimal(allocation.affiliate).div(100);
  const earning = await transaction.affiliateEarning.create({
    data: { orderItemId, affiliateId: item.affiliateAttribution.affiliateId, amount, status: "PENDING" }
  });
  await transaction.orderItem.update({
    where: { id: orderItemId },
    data: { vendorEarnings: new Prisma.Decimal(allocation.vendor).div(100) },
    select: { id: true }
  });
  await transaction.affiliateWallet.upsert({
    where: { affiliateId: earning.affiliateId },
    create: { affiliateId: earning.affiliateId, pendingBalance: amount },
    update: { pendingBalance: { increment: amount } }
  });
  await transaction.affiliateEarningEntry.create({
    data: { earningId: earning.id, type: "ACCRUAL", amount, idempotencyKey: `affiliate-accrual-${orderItemId}` }
  });
  return earning;
}
