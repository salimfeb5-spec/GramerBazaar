/**
 * Payout management: settings, vendor earnings / commission records, payout audit log, auto release.
 *
 * Workflow (VendorPayout.status):
 *   HELD     "Payment received"        customer paid; funds held through delivery, return window and hold days
 *   READY    "Awaiting admin release"  eligible; an admin clicks "Release Payment" (or auto release does)
 *   FAILED   "Release failed"          the transfer failed; can be released again
 *   TRANSFERRED "Paid to vendor"       Stripe Connect transfer (or recorded PayPal/Venmo payout) done
 *
 * Money split per vendor per order (VendorEarning):
 *   gross (vendor's product subtotal) − marketplace commission − affiliate = vendor net (paid out)
 *   Shipping and tax are recorded for reporting and stay with GramerBazaar (see shippingAmount/taxAmount).
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { noPayoutVendorIds } from "@/lib/cj/payout-guard";
import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { getCommissionRate } from "@/lib/commission";
import { VENDOR_PAYABLE_ITEM } from "@/lib/supplier-payout";

type Client = PrismaClient | Prisma.TransactionClient;

export type PayoutSettings = {
  commissionRate: number;
  autoRelease: boolean;
  /** Minimum days after payment before a payout can be released (on top of delivery + return window). */
  holdDays: number;
  /** Auto release only sends a vendor's payouts once their releasable total reaches this amount. */
  minimumAmount: number;
};

export const DEFAULT_PAYOUT_SETTINGS = { autoRelease: false, holdDays: 7, minimumAmount: 0 } as const;

const SETTING_KEYS = {
  autoRelease: "payout_auto_release",
  holdDays: "payout_hold_days",
  minimumAmount: "payout_minimum_amount"
} as const;

export async function getPayoutSettings(): Promise<PayoutSettings> {
  const [commissionRate, rows] = await Promise.all([
    getCommissionRate(),
    prisma.siteSetting.findMany({ where: { key: { in: Object.values(SETTING_KEYS) } }, select: { key: true, value: true } })
  ]);
  const value = (key: string) => rows.find((row) => row.key === key)?.value;
  const holdDays = Number(value(SETTING_KEYS.holdDays) ?? DEFAULT_PAYOUT_SETTINGS.holdDays);
  const minimumAmount = Number(value(SETTING_KEYS.minimumAmount) ?? DEFAULT_PAYOUT_SETTINGS.minimumAmount);
  return {
    commissionRate,
    autoRelease: value(SETTING_KEYS.autoRelease) === "true",
    holdDays: Number.isFinite(holdDays) && holdDays >= 0 ? Math.floor(holdDays) : DEFAULT_PAYOUT_SETTINGS.holdDays,
    minimumAmount: Number.isFinite(minimumAmount) && minimumAmount >= 0 ? minimumAmount : DEFAULT_PAYOUT_SETTINGS.minimumAmount
  };
}

export async function savePayoutSettings(input: PayoutSettings, adminUserId: string) {
  const before = await getPayoutSettings();
  const entries: Array<[string, string]> = [
    ["marketplace_commission_rate", String(input.commissionRate)],
    [SETTING_KEYS.autoRelease, input.autoRelease ? "true" : "false"],
    [SETTING_KEYS.holdDays, String(input.holdDays)],
    [SETTING_KEYS.minimumAmount, input.minimumAmount.toFixed(2)]
  ];
  await prisma.$transaction(async (transaction) => {
    for (const [key, value] of entries) {
      await transaction.siteSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
    }
    await logPayout(transaction, {
      idempotencyKey: `settings-${Date.now()}-${adminUserId}`,
      action: "SETTINGS_CHANGED",
      actorUserId: adminUserId,
      message: "Payout settings updated",
      details: { before, after: input }
    });
  });
  return getPayoutSettings();
}

/** Cutoff date: payouts for orders paid on or before it have passed the hold period. */
export function holdCutoff(settings: Pick<PayoutSettings, "holdDays">, now = new Date()) {
  return new Date(now.getTime() - settings.holdDays * 24 * 60 * 60 * 1000);
}

/** Order filter for the hold period (orders without paidAt fall back to createdAt). */
export function pastHoldPeriod(cutoff: Date): Prisma.OrderWhereInput {
  return { OR: [{ paidAt: { lte: cutoff } }, { paidAt: null, createdAt: { lte: cutoff } }] };
}

export type PayoutLogEntry = {
  idempotencyKey: string;
  action: string;
  payoutId?: string | null;
  orderId?: string | null;
  vendorId?: string | null;
  fromStatus?: string | null;
  toStatus?: string | null;
  amount?: Prisma.Decimal | number | null;
  transactionId?: string | null;
  actorUserId?: string | null;
  message?: string | null;
  details?: Prisma.InputJsonValue;
};

/** Append to the payout audit log. Idempotent per idempotencyKey. */
export async function logPayout(client: Client, entry: PayoutLogEntry) {
  await client.payoutLog.createMany({
    data: [{
      ...entry,
      amount: entry.amount === undefined || entry.amount === null ? null : new Prisma.Decimal(entry.amount)
    }],
    skipDuplicates: true
  });
}

/**
 * Record the vendor earnings + commission split for a paid order (one row per vendor) and link it to
 * that vendor's payout. Values come from the order lines priced at checkout; nothing is recalculated
 * later. Idempotent: safe for webhook retries.
 */
export async function recordOrderEarnings(orderId: string, options: { vendorShipping?: boolean } = {}) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true, currency: true, paymentMethod: true, paymentStatus: true, subtotal: true, tax: true,
      // The GramerBazaar Official Store (CJ products) has no vendor earnings records.
      items: { where: { vendorId: { not: null, notIn: await noPayoutVendorIds() }, ...VENDOR_PAYABLE_ITEM }, select: { vendorId: true, unitPrice: true, quantity: true, marketplaceFee: true, vendorEarnings: true, affiliateEarning: { select: { amount: true } } } },
      vendorShippingAllocations: { select: { vendorId: true, shippingCost: true } },
      payouts: { select: { id: true, vendorId: true, amount: true, status: true } }
    }
  });
  if (!order || (order.paymentStatus !== "PAID" && order.paymentStatus !== "REFUNDED")) return 0;
  const byVendor = new Map<string, { gross: Prisma.Decimal; fee: Prisma.Decimal; affiliate: Prisma.Decimal; net: Prisma.Decimal }>();
  for (const item of order.items) {
    if (!item.vendorId) continue;
    const totals = byVendor.get(item.vendorId) ?? { gross: new Prisma.Decimal(0), fee: new Prisma.Decimal(0), affiliate: new Prisma.Decimal(0), net: new Prisma.Decimal(0) };
    totals.gross = totals.gross.add(item.unitPrice.mul(item.quantity));
    totals.fee = totals.fee.add(item.marketplaceFee);
    totals.affiliate = totals.affiliate.add(item.affiliateEarning?.amount ?? 0);
    totals.net = totals.net.add(item.vendorEarnings);
    byVendor.set(item.vendorId, totals);
  }
  const subtotal = new Prisma.Decimal(order.subtotal);
  let created = 0;
  for (const [vendorId, totals] of byVendor) {
    const payout = order.payouts.find((entry) => entry.vendorId === vendorId);
    // Cash on Delivery through GramerBazaar's courier account: the delivery fee stays with GramerBazaar (vendorShipping=false).
    const shipping = options.vendorShipping === false ? new Prisma.Decimal(0) : order.vendorShippingAllocations.filter((entry) => entry.vendorId === vendorId).reduce((sum, entry) => sum.add(entry.shippingCost), new Prisma.Decimal(0));
    // Tax is attributed to vendors in proportion to their share of the product subtotal.
    const tax = subtotal.greaterThan(0) ? new Prisma.Decimal(order.tax).mul(totals.gross).div(subtotal).toDecimalPlaces(2) : new Prisma.Decimal(0);
    const rate = totals.gross.greaterThan(0) ? Prisma.Decimal.min(new Prisma.Decimal("99.99"), totals.fee.div(totals.gross).mul(100).toDecimalPlaces(2)) : new Prisma.Decimal(0);
    await prisma.$transaction(async (transaction) => {
      const earning = await transaction.vendorEarning.createMany({
        data: [{
          orderId, vendorId, payoutId: payout?.id ?? null,
          grossAmount: totals.gross, shippingAmount: shipping, taxAmount: tax,
          commissionRate: rate, commissionAmount: totals.fee, affiliateAmount: totals.affiliate, netAmount: totals.net.add(shipping),
          currency: order.currency, paymentMethod: order.paymentMethod
        }],
        skipDuplicates: true
      });
      await transaction.commissionRecord.createMany({
        data: [{ orderId, vendorId, rate, baseAmount: totals.gross, amount: totals.fee, currency: order.currency }],
        skipDuplicates: true
      });
      if (payout) {
        await transaction.vendorEarning.updateMany({ where: { orderId, vendorId, payoutId: null }, data: { payoutId: payout.id } });
        await logPayout(transaction, {
          idempotencyKey: `payment-received-${payout.id}`,
          action: "PAYMENT_RECEIVED",
          payoutId: payout.id, orderId, vendorId,
          toStatus: payout.status,
          amount: payout.amount,
          message: `Customer payment received (${order.paymentMethod}). Vendor net ${totals.net.add(shipping).toFixed(2)} (incl. shipping ${shipping.toFixed(2)}), commission ${totals.fee.toFixed(2)}.`
        });
      }
      created += earning.count;
    });
  }
  return created;
}

/** Stripe Checkout: which wallet the card payment came from (apple_pay, google_pay, link…) or "card". */
export async function stripePaymentMethodDetail(stripe: Stripe, paymentIntentId: string) {
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge"] });
  const charge = typeof intent.latest_charge === "object" ? intent.latest_charge : null;
  const details = charge?.payment_method_details;
  if (!details) return null;
  if (details.type === "card") return details.card?.wallet?.type ?? "card";
  return details.type;
}

const paymentDetailLabels: Record<string, string> = {
  card: "Card", apple_pay: "Apple Pay", google_pay: "Google Pay", link: "Link", samsung_pay: "Samsung Pay",
  paypal: "PayPal", venmo: "Venmo", paylater: "PayPal Pay Later", cashapp: "Cash App Pay", amazon_pay: "Amazon Pay"
};

export function paymentDetailLabel(detail: string | null | undefined, method: string) {
  if (detail && paymentDetailLabels[detail]) return paymentDetailLabels[detail];
  if (method === "STRIPE") return "Card (Stripe)";
  if (method === "PAYLATER") return "PayPal Pay Later";
  if (method === "CASH_ON_DELIVERY") return "Cash on delivery";
  return method.charAt(0) + method.slice(1).toLowerCase();
}

export const payoutStatusLabels: Record<string, string> = {
  PENDING: "Payment received",
  HELD: "Payment received",
  READY: "Awaiting admin release",
  FAILED: "Release failed — retry",
  TRANSFERRED: "Paid to vendor",
  NO_PAYOUT_DUE: "No payout due",
  WALLET_ERROR: "Needs reconciliation",
  PARTIALLY_REVERSED: "Paid, partly reversed",
  REVERSED: "Reversed"
};

export function payoutStatusLabel(status: string, transferStatus?: string | null) {
  if (transferStatus === "PROCESSING") return "Release in progress";
  return payoutStatusLabels[status] ?? status.replaceAll("_", " ").toLowerCase();
}
