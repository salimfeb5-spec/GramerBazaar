/**
 * Payment reversals for PayPal / Venmo orders: a lost dispute, a chargeback reversal, or a refund
 * issued directly in PayPal.
 *
 * Settling a reversal applies, in ONE serializable transaction and exactly once per reversal:
 *   - refund ledger entries (customer REFUND, marketplace REFUND/PARTIAL_REFUND,
 *     per-item COMMISSION_REVERSAL and vendor REFUND) — same entry types as a return refund
 *   - vendor earnings reversal: unpaid payouts are reduced (pending/available balance deducted);
 *     already-paid amounts go to the vendor recovery balance, which is deducted automatically from
 *     the vendor's next payouts (existing recovery workflow)
 *   - affiliate earnings reversal (existing reverseAffiliateEarning, keyed per reversal + item)
 *   - marketplace commission reversal
 *   - payment status REFUNDED when the order is fully refunded
 *
 * Idempotency:
 *   - one PaymentReversal per provider event key (unique idempotencyKey)
 *   - the reversal row is locked (FOR UPDATE) and settled only from PENDING
 *   - every ledger / affiliate / audit row has a unique key
 *   - amounts are capped at what is still unrefunded, so overlapping sources
 *     (return refunds, delivery-dispute refunds, other reversals) can never reverse twice
 */
import { logPayout } from "@/lib/payout-management";
import { Prisma, type PaymentProvider } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { reverseAffiliateEarning } from "@/lib/affiliate-refund";
import { ADMIN_ROLES } from "@/lib/admin-roles";

export type ReversalSource = "DISPUTE_LOST" | "CAPTURE_REVERSED" | "PROVIDER_REFUND";

const cents = (value: Prisma.Decimal | number | string) => Math.round(Number(value) * 100);
const money = (value: number) => new Prisma.Decimal(value).div(100);

type Tx = Prisma.TransactionClient;

/**
 * Split `amount` across components proportionally to their remaining size (largest-remainder
 * method), so the parts always add up to exactly `amount` and never exceed a component.
 */
export function allocateReversal(components: Array<{ key: string; cents: number }>, amount: number) {
  const total = components.reduce((sum, component) => sum + Math.max(0, component.cents), 0);
  const result = new Map<string, number>();
  if (total <= 0 || amount <= 0) {
    for (const component of components) result.set(component.key, 0);
    return result;
  }
  if (amount >= total) {
    for (const component of components) result.set(component.key, Math.max(0, component.cents));
    return result;
  }
  let assigned = 0;
  const remainders: Array<{ key: string; remainder: number; cap: number }> = [];
  for (const component of components) {
    const size = Math.max(0, component.cents);
    const exact = size * amount / total;
    const floor = Math.floor(exact);
    result.set(component.key, floor);
    assigned += floor;
    remainders.push({ key: component.key, remainder: exact - floor, cap: size });
  }
  remainders.sort((a, b) => b.remainder - a.remainder || a.key.localeCompare(b.key));
  for (const entry of remainders) {
    if (assigned >= amount) break;
    const current = result.get(entry.key) ?? 0;
    if (current < entry.cap) {
      result.set(entry.key, current + 1);
      assigned++;
    }
  }
  return result;
}

/** Insert an audit row once. Returns false when it already existed (retry / duplicate event). */
export async function auditOnce(tx: Tx, data: { idempotencyKey: string; action: string; orderId?: string | null; paypalDisputeId?: string | null; paymentReversalId?: string | null; details?: Prisma.InputJsonValue }) {
  const created = await tx.paymentAuditEvent.createMany({ data: [data], skipDuplicates: true });
  return created.count === 1;
}

export async function notifyAdminsTx(tx: Tx, title: string, message: string) {
  const admins = await tx.user.findMany({ where: { role: { in: [...ADMIN_ROLES] }, isActive: true }, select: { id: true } });
  if (admins.length) await tx.notification.createMany({ data: admins.map(({ id }) => ({ userId: id, title, message })) });
}

function isRetryable(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002");
}

async function withRetry<T>(run: () => Promise<T>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt < 4 && isRetryable(error)) continue;
      throw error;
    }
  }
}

/** Create the reversal for a provider event, or return the existing one (same key). */
export async function ensurePaymentReversal(input: {
  orderId: string;
  provider: PaymentProvider;
  source: ReversalSource;
  idempotencyKey: string;
  providerReference: string;
  paypalDisputeId?: string | null;
  requestedCents: number;
  currency: string;
}) {
  const existing = await prisma.paymentReversal.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) {
    if (cents(existing.requestedAmount) !== input.requestedCents) {
      await prisma.$transaction(async (tx) => {
        const added = await auditOnce(tx, {
          idempotencyKey: `reversal-amount-mismatch-${existing.id}-${input.source}-${input.requestedCents}`,
          action: "REVERSAL_AMOUNT_MISMATCH",
          orderId: existing.orderId,
          paymentReversalId: existing.id,
          paypalDisputeId: existing.paypalDisputeId,
          details: { recordedCents: cents(existing.requestedAmount), reportedCents: input.requestedCents, source: input.source }
        });
        if (added) await notifyAdminsTx(tx, "PayPal reversal amount mismatch", `Reversal ${existing.providerReference} was recorded for ${(cents(existing.requestedAmount) / 100).toFixed(2)} but PayPal later reported ${(input.requestedCents / 100).toFixed(2)} (${input.source}). Review the PayPal transaction history.`);
      });
    }
    return existing;
  }
  try {
    return await prisma.paymentReversal.create({
      data: {
        orderId: input.orderId,
        provider: input.provider,
        source: input.source,
        idempotencyKey: input.idempotencyKey,
        providerReference: input.providerReference,
        paypalDisputeId: input.paypalDisputeId ?? null,
        requestedAmount: money(input.requestedCents),
        currency: input.currency.toUpperCase()
      }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return prisma.paymentReversal.findUniqueOrThrow({ where: { idempotencyKey: input.idempotencyKey } });
    }
    throw error;
  }
}

type VendorEffect = { vendorId: string; userId: string; vendorCents: number; recoveryCents: number; payoutStatus: string };

/** Apply a reversal exactly once. Returns null when it was already settled. */
export async function settlePaymentReversal(reversalId: string) {
  const outcome = await withRetry(() => prisma.$transaction((tx) => settleInTransaction(tx, reversalId), {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    maxWait: 10_000,
    timeout: 30_000
  }));
  return outcome;
}

async function settleInTransaction(tx: Tx, reversalId: string) {
  await tx.$queryRaw`SELECT "id" FROM "PaymentReversal" WHERE "id" = ${reversalId} FOR UPDATE`;
  const reversal = await tx.paymentReversal.findUniqueOrThrow({ where: { id: reversalId } });
  if (reversal.status !== "PENDING") return null;
  await tx.$queryRaw`SELECT "id" FROM "OrderItem" WHERE "orderId" = ${reversal.orderId} ORDER BY "id" FOR UPDATE`;

  const order = await tx.order.findUniqueOrThrow({
    where: { id: reversal.orderId },
    select: {
      id: true, orderNumber: true, userId: true, total: true, shipping: true, tax: true, currency: true, paymentStatus: true,
      items: {
        orderBy: { id: "asc" },
        select: {
          id: true, productName: true, vendorId: true, vendorEarnings: true, marketplaceFee: true,
          vendor: { select: { userId: true } },
          affiliateEarning: { select: { amount: true, reversedAmount: true } }
        }
      }
    }
  });

  // What earlier refunds already took back.
  const [returnRefunds, deliveryRefund, priorAllocations, priorReversals, vendorPayouts] = await Promise.all([
    tx.stripeRefundRecord.findMany({
      where: { status: "succeeded", case: { orderId: order.id } },
      select: { amount: true, vendorReversalAmount: true, commissionReversed: true, case: { select: { orderItemId: true } } }
    }),
    tx.deliveryDisputeRefund.findFirst({ where: { status: "succeeded", dispute: { orderId: order.id } }, select: { id: true } }),
    tx.paymentReversalAllocation.findMany({
      where: { reversal: { orderId: order.id, status: "SETTLED" } },
      select: { orderItemId: true, vendorId: true, vendorAmount: true, commissionAmount: true, shippingAmount: true }
    }),
    tx.paymentReversal.findMany({ where: { orderId: order.id, status: "SETTLED" }, select: { amount: true, shippingAmount: true } }),
    tx.vendorPayout.findMany({ where: { orderId: order.id }, select: { vendorId: true, shippingAmount: true } })
  ]);
  // Shipping collected for a vendor was paid to that vendor, so reversing it comes out of their earnings.
  const vendorShippingCents = new Map(vendorPayouts.map((payout) => [payout.vendorId, cents(payout.shippingAmount)]));
  const firstItemByVendor = new Map<string, string>();
  for (const item of order.items) if (item.vendorId && !firstItemByVendor.has(item.vendorId)) firstItemByVendor.set(item.vendorId, item.id);

  const components: Array<{ key: string; cents: number }> = [];
  if (!deliveryRefund) {
    for (const item of order.items) {
      const vendorTaken = returnRefunds.filter((refund) => refund.case.orderItemId === item.id).reduce((sum, refund) => sum + cents(refund.vendorReversalAmount), 0)
        + priorAllocations.filter((allocation) => allocation.orderItemId === item.id).reduce((sum, allocation) => sum + cents(allocation.vendorAmount), 0);
      const commissionTaken = returnRefunds.filter((refund) => refund.case.orderItemId === item.id).reduce((sum, refund) => sum + cents(refund.commissionReversed), 0)
        + priorAllocations.filter((allocation) => allocation.orderItemId === item.id).reduce((sum, allocation) => sum + cents(allocation.commissionAmount), 0);
      components.push({ key: `v:${item.id}`, cents: Math.max(0, cents(item.vendorEarnings) - vendorTaken) });
      components.push({ key: `c:${item.id}`, cents: Math.max(0, cents(item.marketplaceFee) - commissionTaken) });
      const affiliate = item.affiliateEarning ? cents(item.affiliateEarning.amount) - cents(item.affiliateEarning.reversedAmount) : 0;
      components.push({ key: `a:${item.id}`, cents: Math.max(0, affiliate) });
    }
    let vendorShippingTotal = 0;
    let vendorShippingTaken = 0;
    for (const [vendorId, shipping] of vendorShippingCents) {
      if (!firstItemByVendor.has(vendorId)) continue;
      const taken = priorAllocations.filter((allocation) => allocation.vendorId === vendorId).reduce((sum, allocation) => sum + cents(allocation.shippingAmount), 0);
      vendorShippingTotal += shipping;
      vendorShippingTaken += Math.min(shipping, taken);
      components.push({ key: `s:${vendorId}`, cents: Math.max(0, shipping - taken) });
    }
    // Remaining shipping (not paid to a vendor) and tax stay with the marketplace.
    const shippingTaken = priorReversals.reduce((sum, prior) => sum + cents(prior.shippingAmount), 0) - vendorShippingTaken;
    components.push({ key: "shipping", cents: Math.max(0, cents(order.shipping) - vendorShippingTotal + cents(order.tax) - shippingTaken) });
  }
  const refundable = components.reduce((sum, component) => sum + component.cents, 0);
  const apply = Math.min(cents(reversal.requestedAmount), refundable);

  if (apply <= 0) {
    await tx.paymentReversal.update({ where: { id: reversal.id }, data: { status: "NOTHING_TO_REVERSE", settledAt: new Date() } });
    await auditOnce(tx, {
      idempotencyKey: `reversal-nothing-${reversal.id}`,
      action: "REVERSAL_NOTHING_TO_REVERSE",
      orderId: order.id,
      paymentReversalId: reversal.id,
      paypalDisputeId: reversal.paypalDisputeId,
      details: { requestedCents: cents(reversal.requestedAmount), reason: "Order was already fully refunded." }
    });
    await notifyAdminsTx(tx, "PayPal reversal already covered", `${reversal.source} ${reversal.providerReference} for order ${order.orderNumber}: the order was already fully refunded, so no further balances were changed. Check PayPal for a duplicate refund.`);
    return { reversalId: reversal.id, amountCents: 0, vendors: [] as VendorEffect[] };
  }

  const allocation = allocateReversal(components, apply);
  const part = (key: string) => allocation.get(key) ?? 0;
  const reference = reversal.providerReference;
  const currency = order.currency;
  const ledger: Prisma.FinancialLedgerEntryCreateManyInput[] = [
    {
      orderId: order.id, userId: order.userId, accountType: "CUSTOMER", type: "REFUND", amount: money(apply), currency,
      description: `${reversal.source.replaceAll("_", " ").toLowerCase()} for ${order.orderNumber}`,
      idempotencyKey: `reversal-customer-${reversal.id}`, stripeObjectId: reference
    },
    {
      orderId: order.id, accountType: "MARKETPLACE", type: apply >= cents(order.total) ? "REFUND" : "PARTIAL_REFUND", amount: money(apply).negated(), currency,
      description: `PayPal ${reversal.source.replaceAll("_", " ").toLowerCase()} for ${order.orderNumber}`,
      idempotencyKey: `reversal-marketplace-${reversal.id}`, stripeObjectId: reference
    }
  ];

  const vendorEffects = new Map<string, VendorEffect & { items: Array<{ itemId: string; vendorCents: number }> }>();
  let vendorTotal = 0;
  let commissionTotal = 0;
  let affiliateTotal = 0;
  let vendorShippingReversed = 0;
  for (const item of order.items) {
    const vendorCents = part(`v:${item.id}`);
    const commissionCents = part(`c:${item.id}`);
    const affiliateCents = part(`a:${item.id}`);
    const shippingCents = item.vendorId && firstItemByVendor.get(item.vendorId) === item.id ? part(`s:${item.vendorId}`) : 0;
    if (!vendorCents && !commissionCents && !affiliateCents && !shippingCents) continue;
    vendorShippingReversed += shippingCents;
    vendorTotal += vendorCents; // vendor shipping is counted in the reversal's shippingAmount
    commissionTotal += commissionCents;
    affiliateTotal += affiliateCents;
    await tx.paymentReversalAllocation.create({
      data: {
        reversalId: reversal.id, orderItemId: item.id, vendorId: item.vendorId,
        vendorAmount: money(vendorCents), commissionAmount: money(commissionCents), affiliateAmount: money(affiliateCents),
        shippingAmount: money(shippingCents)
      }
    });
    if (commissionCents) {
      ledger.push({
        orderId: order.id, orderItemId: item.id, vendorId: item.vendorId, accountType: "MARKETPLACE", type: "COMMISSION_REVERSAL",
        amount: money(commissionCents).negated(), currency, description: `Commission reversal (${reversal.source}) for ${order.orderNumber}`,
        idempotencyKey: `reversal-commission-${reversal.id}-${item.id}`, stripeObjectId: reference
      });
    }
    if (shippingCents && item.vendorId) {
      ledger.push({
        orderId: order.id, vendorId: item.vendorId, accountType: "VENDOR", type: "REFUND",
        amount: money(shippingCents).negated(), currency, description: `Vendor shipping reversed (${reversal.source}) for ${order.orderNumber}`,
        idempotencyKey: `reversal-vendor-shipping-${reversal.id}-${item.vendorId}`, stripeObjectId: reference
      });
    }
    if ((vendorCents || shippingCents) && item.vendorId) {
      if (vendorCents) {
        ledger.push({
          orderId: order.id, orderItemId: item.id, vendorId: item.vendorId, accountType: "VENDOR", type: "REFUND",
          amount: money(vendorCents).negated(), currency, description: `Vendor share reversed (${reversal.source}) for ${order.orderNumber}`,
          idempotencyKey: `reversal-vendor-${reversal.id}-${item.id}`, stripeObjectId: reference
        });
      }
      const effect = vendorEffects.get(item.vendorId) ?? { vendorId: item.vendorId, userId: item.vendor?.userId ?? "", vendorCents: 0, recoveryCents: 0, payoutStatus: "NONE", items: [] };
      effect.vendorCents += vendorCents + shippingCents;
      effect.items.push({ itemId: item.id, vendorCents: vendorCents + shippingCents });
      vendorEffects.set(item.vendorId, effect);
    }
    if (affiliateCents) {
      await reverseAffiliateEarning(tx, item.id, `paypal-reversal-${reversal.id}-${item.id}`, money(affiliateCents));
    }
  }
  await tx.financialLedgerEntry.createMany({ data: ledger, skipDuplicates: true });

  // Vendor balances: reduce what has not been paid out; recover what has.
  for (const effect of vendorEffects.values()) {
    const amount = money(effect.vendorCents);
    const payout = await tx.vendorPayout.findUnique({
      where: { vendorId_orderId: { vendorId: effect.vendorId, orderId: order.id } },
      select: { id: true, amount: true, status: true, transferStatus: true }
    });
    let recovery = new Prisma.Decimal(0);
    const unpaid = payout && ["HELD", "READY", "FAILED"].includes(payout.status) && payout.transferStatus !== "PROCESSING";
    if (payout && unpaid) {
      const balanceField = payout.status === "HELD" ? "pendingBalance" : "availableBalance";
      const wallet = await tx.vendorWallet.findUnique({ where: { vendorId: effect.vendorId }, select: { pendingBalance: true, availableBalance: true } });
      const reducible = Prisma.Decimal.min(payout.amount, amount);
      const deduct = Prisma.Decimal.min(wallet?.[balanceField] ?? new Prisma.Decimal(0), reducible);
      if (deduct.greaterThan(0)) {
        await tx.vendorWallet.update({ where: { vendorId: effect.vendorId }, data: { [balanceField]: { decrement: deduct } } });
      }
      // Anything not covered by this unpaid payout (e.g. it was already reduced by recovery offsets) is recovered later.
      recovery = amount.sub(deduct);
      const remaining = Prisma.Decimal.max(new Prisma.Decimal(0), payout.amount.sub(reducible));
      await tx.vendorPayout.update({
        where: { id: payout.id },
        data: { amount: remaining, ...(remaining.isZero() ? { status: "NO_PAYOUT_DUE" } : {}) }
      });
    } else {
      // Already paid (TRANSFERRED / PARTIALLY_REVERSED / REVERSED / offset to NO_PAYOUT_DUE), transfer in flight, or no payout row.
      recovery = amount;
    }
    if (recovery.greaterThan(0)) {
      await tx.vendorWallet.upsert({
        where: { vendorId: effect.vendorId },
        update: { recoveryBalance: { increment: recovery } },
        create: { vendorId: effect.vendorId, recoveryBalance: recovery }
      });
    }
    await tx.vendorWallet.upsert({
      where: { vendorId: effect.vendorId },
      update: { refundDeductions: { increment: amount } },
      create: { vendorId: effect.vendorId, refundDeductions: amount }
    });
    effect.recoveryCents = cents(recovery);
    effect.payoutStatus = payout ? `${payout.status}${payout.transferStatus === "PROCESSING" ? "/PROCESSING" : ""}` : "NONE";
    await logPayout(tx, {
      idempotencyKey: `reversed-${reversal.id}-${effect.vendorId}`,
      action: "REVERSED",
      payoutId: payout?.id ?? null, orderId: order.id, vendorId: effect.vendorId,
      fromStatus: payout?.status ?? null, amount, transactionId: reference ?? null,
      message: `${reversal.source} reversal: vendor earnings −${amount.toFixed(2)}${recovery.greaterThan(0) ? `, ${recovery.toFixed(2)} added to recovery balance (already paid out)` : ""}.`
    });
    // Record payout status and recovery on the allocation rows (recovery assigned in item order).
    let recoveryLeft = effect.recoveryCents;
    for (const line of effect.items) {
      const lineRecovery = Math.min(recoveryLeft, line.vendorCents);
      recoveryLeft -= lineRecovery;
      await tx.paymentReversalAllocation.update({
        where: { reversalId_orderItemId: { reversalId: reversal.id, orderItemId: line.itemId } },
        data: { payoutStatus: effect.payoutStatus, recoveryAmount: money(lineRecovery) }
      });
    }
  }
  // Commission deductions are tracked per vendor like return refunds.
  for (const item of order.items) {
    const commissionCents = part(`c:${item.id}`);
    if (!commissionCents || !item.vendorId) continue;
    await tx.vendorWallet.upsert({
      where: { vendorId: item.vendorId },
      update: { commissionDeductions: { increment: money(commissionCents) } },
      create: { vendorId: item.vendorId, commissionDeductions: money(commissionCents) }
    });
  }

  // PaymentReversal.shippingAmount = all shipping + tax taken back (marketplace part + vendor shipping).
  const shippingCents = part("shipping") + vendorShippingReversed;
  await tx.paymentReversal.update({
    where: { id: reversal.id },
    data: {
      status: "SETTLED",
      settledAt: new Date(),
      amount: money(apply),
      vendorAmount: money(vendorTotal),
      commissionAmount: money(commissionTotal),
      affiliateAmount: money(affiliateTotal),
      shippingAmount: money(shippingCents)
    }
  });

  // Fully refunded? (return refunds + delivery-dispute refunds + reversals)
  const refundedCents = returnRefunds.reduce((sum, refund) => sum + cents(refund.amount), 0)
    + priorReversals.reduce((sum, prior) => sum + cents(prior.amount), 0) + apply;
  const fullyRefunded = refundedCents >= cents(order.total);
  if (fullyRefunded) {
    await tx.order.update({ where: { id: order.id }, data: { paymentStatus: "REFUNDED", status: "REFUNDED" } });
  }

  const vendors = [...vendorEffects.values()].map(({ vendorId, userId, vendorCents, recoveryCents, payoutStatus }) => ({ vendorId, userId, vendorCents, recoveryCents, payoutStatus }));
  await auditOnce(tx, {
    idempotencyKey: `reversal-settled-${reversal.id}`,
    action: "REVERSAL_SETTLED",
    orderId: order.id,
    paymentReversalId: reversal.id,
    paypalDisputeId: reversal.paypalDisputeId,
    details: {
      source: reversal.source, providerReference: reference, requestedCents: cents(reversal.requestedAmount), appliedCents: apply,
      vendorCents: vendorTotal, commissionCents: commissionTotal, affiliateCents: affiliateTotal, shippingCents, fullyRefunded,
      vendors: vendors.map((vendor) => ({ vendorId: vendor.vendorId, vendorCents: vendor.vendorCents, recoveryCents: vendor.recoveryCents, payoutStatus: vendor.payoutStatus }))
    }
  });

  const label = reversal.source === "DISPUTE_LOST" ? "Dispute lost" : reversal.source === "CAPTURE_REVERSED" ? "Payment reversed (chargeback)" : "Refund issued in PayPal";
  await notifyAdminsTx(tx, `${label}: ${order.orderNumber}`,
    `${currency} ${(apply / 100).toFixed(2)} was taken back (${reference}). Vendor earnings −${(vendorTotal / 100).toFixed(2)}, commission −${(commissionTotal / 100).toFixed(2)}, affiliate −${(affiliateTotal / 100).toFixed(2)}, shipping/tax −${(shippingCents / 100).toFixed(2)}.` +
    (vendors.some((vendor) => vendor.recoveryCents > 0) ? ` Recovery balances created: ${vendors.filter((vendor) => vendor.recoveryCents > 0).map((vendor) => `${vendor.vendorId} ${(vendor.recoveryCents / 100).toFixed(2)}`).join(", ")}.` : ""));
  for (const vendor of vendors) {
    if (!vendor.userId) continue;
    await tx.notification.create({
      data: {
        userId: vendor.userId,
        orderId: order.id,
        title: "Order payment reversed",
        message: `The customer's payment for order ${order.orderNumber} was reversed (${label.toLowerCase()}). ${currency} ${(vendor.vendorCents / 100).toFixed(2)} of your earnings were reversed` +
          (vendor.recoveryCents > 0 ? `; ${currency} ${(vendor.recoveryCents / 100).toFixed(2)} was already paid out and will be deducted from your future payouts.` : ".")
      }
    });
  }
  return { reversalId: reversal.id, amountCents: apply, vendors };
}
