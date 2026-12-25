/**
 * Admin → Payment Settings: Cash on Delivery (active), bKash and SSLCommerz (prepared, disabled).
 *
 * Credentials are never stored in the database or shown anywhere: they are read from Vercel environment
 * variables on the server, and only "set / missing" is reported.
 *   bKash Tokenized Checkout: BKASH_APP_KEY, BKASH_APP_SECRET, BKASH_USERNAME, BKASH_PASSWORD
 *   SSLCommerz hosted checkout: SSLCOMMERZ_STORE_ID, SSLCOMMERZ_STORE_PASSWORD
 * bKash and SSLCommerz cannot be enabled yet: their checkout, server-side validation, callbacks and refunds
 * are not built. They will be built and tested in sandbox after merchant approval.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { isPaymentMethodEnabled } from "@/lib/checkout-payment-config";
import { COD_SETTLEABLE_STATUSES } from "@/lib/cod-rules";

export const MERCHANT_STATUSES = ["NOT_APPLIED", "APPLIED", "APPROVED", "REJECTED"] as const;
export const GATEWAY_MODES = ["SANDBOX", "LIVE"] as const;
export const BKASH_ENV = ["BKASH_APP_KEY", "BKASH_APP_SECRET", "BKASH_USERNAME", "BKASH_PASSWORD"] as const;
export const SSLCOMMERZ_ENV = ["SSLCOMMERZ_STORE_ID", "SSLCOMMERZ_STORE_PASSWORD"] as const;
/** Checkout integrations that exist in the code. Enabling a gateway requires its integration. */
export const GATEWAY_INTEGRATION_BUILT = { BKASH: false, SSLCOMMERZ: false } as const;

export class PaymentSettingsError extends Error {
  constructor(message: string) { super(message); this.name = "PaymentSettingsError"; }
}

export function credentialPresence(env: Record<string, string | undefined> = process.env) {
  const has = (key: string) => Boolean(env[key]?.trim());
  return {
    bkash: Object.fromEntries(BKASH_ENV.map((key) => [key, has(key)])) as Record<(typeof BKASH_ENV)[number], boolean>,
    sslcommerz: Object.fromEntries(SSLCOMMERZ_ENV.map((key) => [key, has(key)])) as Record<(typeof SSLCOMMERZ_ENV)[number], boolean>
  };
}

export type GatewayRow = { method: "COD" | "BKASH" | "SSLCOMMERZ"; label: string; status: "Active" | "Disabled"; connection: "Ready" | "Not configured" | "Credentials set — integration not built" };

/** Payment Method | Status | Connection (safe for Sub-Admins: no credentials, no settings). */
export function gatewayRows(settings: { bkashEnabled: boolean; sslcommerzEnabled: boolean }, env: Record<string, string | undefined> = process.env): GatewayRow[] {
  const presence = credentialPresence(env);
  const connection = (present: Record<string, boolean>, built: boolean): GatewayRow["connection"] => !Object.values(present).every(Boolean) ? "Not configured" : built ? "Ready" : "Credentials set — integration not built";
  const codOn = isPaymentMethodEnabled("CASH_ON_DELIVERY");
  return [
    { method: "COD", label: "Cash on Delivery", status: codOn ? "Active" : "Disabled", connection: codOn ? "Ready" : "Not configured" },
    { method: "BKASH", label: "bKash", status: settings.bkashEnabled && GATEWAY_INTEGRATION_BUILT.BKASH ? "Active" : "Disabled", connection: connection(presence.bkash, GATEWAY_INTEGRATION_BUILT.BKASH) },
    { method: "SSLCOMMERZ", label: "SSLCommerz (cards and other methods)", status: settings.sslcommerzEnabled && GATEWAY_INTEGRATION_BUILT.SSLCOMMERZ ? "Active" : "Disabled", connection: connection(presence.sslcommerz, GATEWAY_INTEGRATION_BUILT.SSLCOMMERZ) }
  ];
}

export async function paymentGatewaySettings(db: PrismaClient) {
  return db.paymentGatewaySettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });
}

/** COD overview: orders the courier may have collected, settlements waiting for confirmation, confirmed amounts. */
export async function codCollectionStatus(db: PrismaClient) {
  const [awaiting, awaitingSum, recorded, confirmed] = await Promise.all([
    db.order.count({ where: { paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: { in: [...COD_SETTLEABLE_STATUSES] }, codSettlementLine: { is: null } } }),
    db.order.aggregate({ where: { paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: { in: [...COD_SETTLEABLE_STATUSES] }, codSettlementLine: { is: null } }, _sum: { total: true } }),
    db.codSettlement.count({ where: { status: "RECORDED" } }),
    db.codSettlement.aggregate({ where: { status: "CONFIRMED" }, _sum: { totalReceived: true, totalCharges: true }, _count: { _all: true } })
  ]);
  return {
    awaitingCollection: awaiting, awaitingAmount: Number(awaitingSum._sum.total ?? 0), settlementsToConfirm: recorded,
    confirmedSettlements: confirmed._count._all, confirmedReceived: Number(confirmed._sum.totalReceived ?? 0), courierCharges: Number(confirmed._sum.totalCharges ?? 0)
  };
}

export type GatewaySettingsInput = {
  bkashEnabled?: boolean; bkashMode?: string; bkashMerchantNumber?: string | null; bkashMerchantStatus?: string;
  sslcommerzEnabled?: boolean; sslcommerzMode?: string; sslcommerzMerchantStatus?: string;
};

/** Master Admin update. Enabling a gateway is refused until its checkout integration exists. Audited. */
export async function updatePaymentGatewaySettings(db: PrismaClient, input: GatewaySettingsInput, actorId: string) {
  if (input.bkashEnabled && !GATEWAY_INTEGRATION_BUILT.BKASH) throw new PaymentSettingsError("bKash cannot be enabled yet: the bKash checkout, server-side payment verification and refunds are not built. They will be added and tested in sandbox after merchant approval.");
  if (input.sslcommerzEnabled && !GATEWAY_INTEGRATION_BUILT.SSLCOMMERZ) throw new PaymentSettingsError("SSLCommerz cannot be enabled yet: the hosted checkout, server-side validation, callbacks and refunds are not built. They will be added and tested in sandbox after merchant approval.");
  for (const [field, value] of [["bkashMode", input.bkashMode], ["sslcommerzMode", input.sslcommerzMode]] as const) if (value !== undefined && !(GATEWAY_MODES as readonly string[]).includes(value)) throw new PaymentSettingsError(`${field}: choose Sandbox or Live.`);
  for (const [field, value] of [["bkashMerchantStatus", input.bkashMerchantStatus], ["sslcommerzMerchantStatus", input.sslcommerzMerchantStatus]] as const) if (value !== undefined && !(MERCHANT_STATUSES as readonly string[]).includes(value)) throw new PaymentSettingsError(`${field}: unknown merchant status.`);
  let merchantNumber: string | null | undefined = input.bkashMerchantNumber;
  if (merchantNumber !== undefined && merchantNumber !== null) {
    const digits = merchantNumber.replace(/\D/g, "").replace(/^88(?=01)/, "");
    if (!/^01[3-9]\d{8}$/.test(digits)) throw new PaymentSettingsError("bKash merchant number: enter the 11-digit number (01XXXXXXXXX).");
    merchantNumber = digits;
  }
  const before = await paymentGatewaySettings(db);
  const data: Prisma.PaymentGatewaySettingsUpdateInput = {
    ...(input.bkashMode !== undefined ? { bkashMode: input.bkashMode } : {}),
    ...(merchantNumber !== undefined ? { bkashMerchantNumber: merchantNumber || null } : {}),
    ...(input.bkashMerchantStatus !== undefined ? { bkashMerchantStatus: input.bkashMerchantStatus } : {}),
    ...(input.sslcommerzMode !== undefined ? { sslcommerzMode: input.sslcommerzMode } : {}),
    ...(input.sslcommerzMerchantStatus !== undefined ? { sslcommerzMerchantStatus: input.sslcommerzMerchantStatus } : {}),
    updatedById: actorId
  };
  return db.$transaction(async (tx) => {
    const after = await tx.paymentGatewaySettings.update({ where: { id: "default" }, data });
    const pick = (row: typeof before) => ({ bkashEnabled: row.bkashEnabled, bkashMode: row.bkashMode, bkashMerchantNumber: row.bkashMerchantNumber, bkashMerchantStatus: row.bkashMerchantStatus, sslcommerzEnabled: row.sslcommerzEnabled, sslcommerzMode: row.sslcommerzMode, sslcommerzMerchantStatus: row.sslcommerzMerchantStatus });
    await tx.paymentAuditEvent.create({ data: { action: "PAYMENT_SETTINGS_CHANGED", idempotencyKey: `payment-settings-${after.updatedAt.getTime()}-${actorId}`, details: { actorId, before: pick(before), after: pick(after) } } });
    return after;
  });
}
