/**
 * PayPal REST client (Orders v2 + webhook signature verification).
 * Used for both PayPal and Venmo: Venmo is a PayPal funding source.
 *
 * Environment:
 *   NEXT_PUBLIC_PAYPAL_CLIENT_ID  REST app client id (public; PAYPAL_CLIENT_ID is accepted as a fallback)
 *   PAYPAL_CLIENT_SECRET          REST app secret (server only, used for OAuth + capture)
 *   PAYPAL_ENV                    "live" or "sandbox". When unset: live on Vercel production
 *                                 (VERCEL_ENV=production), sandbox everywhere else.
 *   PAYPAL_WEBHOOK_ID             Webhook ID (not a secret) of the webhook registered for
 *                                 https://<site>/api/paypal/webhook in the same PayPal app + mode.
 *                                 PayPal has no webhook secret: events are verified by sending this id
 *                                 with the signature headers to /v1/notifications/verify-webhook-signature.
 */
import { z } from "zod";
import { MARKET_CURRENCY } from "@/lib/market";

export type PayPalEnvironment = "live" | "sandbox";

export class PayPalNotConfiguredError extends Error {
  constructor() {
    super("PayPal is not configured. Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET.");
    this.name = "PayPalNotConfiguredError";
  }
}

export class PayPalApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly issue: string | null,
    readonly debugId: string | null
  ) {
    super(message);
    this.name = "PayPalApiError";
  }
}

export function getPayPalEnvironment(): PayPalEnvironment {
  const configured = process.env.PAYPAL_ENV?.trim().toLowerCase();
  if (configured === "live" || configured === "production") return "live";
  if (configured === "sandbox") return "sandbox";
  return process.env.VERCEL_ENV === "production" ? "live" : "sandbox";
}

/** Client id shared with the browser (NEXT_PUBLIC_PAYPAL_CLIENT_ID; PAYPAL_CLIENT_ID still accepted). */
export function getPayPalClientId() {
  return (process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID || process.env.PAYPAL_CLIENT_ID || "").trim() || null;
}

/**
 * PayPal does not settle Bangladeshi Taka, so PayPal / Venmo / Pay Later are offered only when the
 * marketplace currency is one PayPal supports (https://developer.paypal.com/reference/currency-codes/).
 */
const PAYPAL_CURRENCIES = new Set(["AUD", "BRL", "CAD", "CNY", "CZK", "DKK", "EUR", "HKD", "HUF", "ILS", "JPY", "MYR", "MXN", "TWD", "NZD", "NOK", "PHP", "PLN", "GBP", "SGD", "SEK", "CHF", "THB", "USD"]);
export function isPayPalCurrencySupported(currency: string = MARKET_CURRENCY) {
  return PAYPAL_CURRENCIES.has(currency.toUpperCase());
}

export function isPayPalConfigured() {
  return Boolean(getPayPalClientId() && process.env.PAYPAL_CLIENT_SECRET && isPayPalCurrencySupported());
}

/** Public values the browser needs to load the PayPal JS SDK. null when PayPal is not configured. */
export function getPayPalPublicConfig() {
  const clientId = getPayPalClientId();
  if (!clientId || !process.env.PAYPAL_CLIENT_SECRET || !isPayPalCurrencySupported()) return null;
  return { clientId, environment: getPayPalEnvironment() };
}

function apiBase() {
  return getPayPalEnvironment() === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
}

const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number() });
let cachedToken: { value: string; expiresAt: number } | null = null;

async function getAccessToken() {
  const clientId = getPayPalClientId();
  const secret = process.env.PAYPAL_CLIENT_SECRET;
  if (!clientId || !secret) throw new PayPalNotConfiguredError();
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const response = await fetch(`${apiBase()}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials",
    cache: "no-store"
  });
  const body: unknown = await response.json().catch(() => null);
  const parsed = tokenSchema.safeParse(body);
  if (!response.ok || !parsed.success) {
    throw new PayPalApiError(`PayPal authentication failed (HTTP ${response.status}).`, response.status, null, response.headers.get("paypal-debug-id"));
  }
  cachedToken = { value: parsed.data.access_token, expiresAt: Date.now() + parsed.data.expires_in * 1000 };
  return cachedToken.value;
}

const errorSchema = z.object({
  name: z.string().optional(),
  message: z.string().optional(),
  debug_id: z.string().optional(),
  details: z.array(z.object({ issue: z.string().optional(), description: z.string().optional() })).optional()
});

async function paypalRequest<T>(path: string, schema: z.ZodType<T>, init: { method: "GET" | "POST"; body?: string; requestId?: string }) {
  const token = await getAccessToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Prefer: "return=representation"
  };
  if (init.requestId) headers["PayPal-Request-Id"] = init.requestId;
  const response = await fetch(`${apiBase()}${path}`, { method: init.method, headers, body: init.body, cache: "no-store" });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = errorSchema.safeParse(body);
    const issue = error.success ? error.data.details?.[0]?.issue ?? error.data.name ?? null : null;
    const description = error.success ? error.data.details?.[0]?.description ?? error.data.message : undefined;
    throw new PayPalApiError(
      `PayPal ${init.method} ${path} failed (HTTP ${response.status}${issue ? `, ${issue}` : ""})${description ? `: ${description}` : ""}`,
      response.status,
      issue,
      (error.success ? error.data.debug_id : undefined) ?? response.headers.get("paypal-debug-id")
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new PayPalApiError(`PayPal ${init.method} ${path} returned an unexpected response.`, response.status, "UNEXPECTED_RESPONSE", response.headers.get("paypal-debug-id"));
  }
  return parsed.data;
}

const moneySchema = z.object({ currency_code: z.string(), value: z.string() });

const captureSchema = z.object({
  id: z.string(),
  status: z.string(),
  amount: moneySchema.optional(),
  custom_id: z.string().optional(),
  invoice_id: z.string().optional(),
  status_details: z.object({ reason: z.string().optional() }).optional()
});

export const paypalOrderSchema = z.object({
  id: z.string(),
  status: z.string(),
  payment_source: z.record(z.string(), z.unknown()).optional(),
  purchase_units: z.array(z.object({
    reference_id: z.string().optional(),
    custom_id: z.string().optional(),
    invoice_id: z.string().optional(),
    amount: moneySchema.optional(),
    payments: z.object({ captures: z.array(captureSchema).optional() }).optional()
  })).optional()
});

export type PayPalOrder = z.infer<typeof paypalOrderSchema>;
export type PayPalCapture = z.infer<typeof captureSchema>;

/** Integer cents → PayPal money string ("12.34"). */
export function centsToPayPalValue(cents: number) {
  if (!Number.isInteger(cents) || cents < 0) throw new Error("Invalid PayPal amount.");
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/** PayPal money string → integer cents, without floating point. null if malformed. */
export function payPalValueToCents(value: string) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "0").padEnd(2, "0"));
}

export type PayPalOrderInput = {
  orderId: string;
  orderNumber: string;
  totalCents: number;
  shippingCents: number;
  taxCents: number;
  /** Coupon discount (Admin → Coupon); 0 when none. */
  discountCents?: number;
  items: Array<{ name: string; quantity: number; unitCents: number }>;
  fundingSource: "PAYPAL" | "VENMO" | "PAYLATER";
};

export async function createPayPalOrder(input: PayPalOrderInput) {
  const discountCents = Math.max(0, input.discountCents ?? 0);
  const itemTotalCents = input.totalCents - input.shippingCents - input.taxCents + discountCents;
  if (itemTotalCents <= 0) throw new Error("PayPal order item total must be positive.");
  const itemsSum = input.items.reduce((sum, item) => sum + item.unitCents * item.quantity, 0);
  // PayPal rejects the order if itemized lines do not add up exactly; itemize only when they do.
  const items = itemsSum === itemTotalCents
    ? input.items.map((item) => ({
      name: item.name.slice(0, 127),
      quantity: String(item.quantity),
      unit_amount: { currency_code: MARKET_CURRENCY, value: centsToPayPalValue(item.unitCents) },
      category: "PHYSICAL_GOODS"
    }))
    : undefined;
  const body = {
    intent: "CAPTURE",
    purchase_units: [{
      reference_id: input.orderId,
      custom_id: input.orderId,
      invoice_id: input.orderNumber,
      description: `GramerBazaar order ${input.orderNumber}`.slice(0, 127),
      amount: {
        currency_code: MARKET_CURRENCY,
        value: centsToPayPalValue(input.totalCents),
        breakdown: {
          item_total: { currency_code: MARKET_CURRENCY, value: centsToPayPalValue(itemTotalCents) },
          shipping: { currency_code: MARKET_CURRENCY, value: centsToPayPalValue(input.shippingCents) },
          tax_total: { currency_code: MARKET_CURRENCY, value: centsToPayPalValue(input.taxCents) },
          ...(discountCents > 0 ? { discount: { currency_code: MARKET_CURRENCY, value: centsToPayPalValue(discountCents) } } : {})
        }
      },
      ...(items ? { items } : {})
    }],
    application_context: {
      brand_name: "GramerBazaar",
      // The delivery address is collected and stored by GramerBazaar checkout.
      shipping_preference: "NO_SHIPPING",
      user_action: "PAY_NOW"
    }
  };
  return paypalRequest("/v2/checkout/orders", paypalOrderSchema, {
    method: "POST",
    body: JSON.stringify(body),
    requestId: `create-${input.orderId}`
  });
}

export async function getPayPalOrder(paypalOrderId: string) {
  return paypalRequest(`/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`, paypalOrderSchema, { method: "GET" });
}

/**
 * Capture an approved PayPal order. Idempotent: the same PayPal-Request-Id replays the
 * original result, and an already-captured order is re-read instead of failing.
 */
export async function capturePayPalOrder(paypalOrderId: string) {
  try {
    return await paypalRequest(`/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, paypalOrderSchema, {
      method: "POST",
      body: "{}",
      requestId: `capture-${paypalOrderId}`
    });
  } catch (error) {
    if (error instanceof PayPalApiError && error.issue === "ORDER_ALREADY_CAPTURED") return getPayPalOrder(paypalOrderId);
    throw error;
  }
}

/** Which wallet the buyer actually paid with, from the PayPal order's payment_source. */
export function paymentSourceProvider(order: PayPalOrder): "PAYPAL" | "VENMO" | null {
  if (!order.payment_source) return null;
  if ("venmo" in order.payment_source) return "VENMO";
  if ("paypal" in order.payment_source) return "PAYPAL";
  return "PAYPAL";
}

const verifySchema = z.object({ verification_status: z.string() });

/** Path of the PayPal webhook handler (src/app/api/paypal/webhook/route.ts). */
export const PAYPAL_WEBHOOK_PATH = "/api/paypal/webhook";

/** Events the webhook handler processes. Subscribe the PayPal webhook to all of these. */
export const PAYPAL_WEBHOOK_EVENTS = [
  "CHECKOUT.ORDER.APPROVED",
  "CHECKOUT.ORDER.COMPLETED",
  "PAYMENT.CAPTURE.COMPLETED",
  "PAYMENT.CAPTURE.PENDING",
  "PAYMENT.CAPTURE.DENIED",
  "PAYMENT.CAPTURE.DECLINED",
  "PAYMENT.CAPTURE.REFUNDED",
  "PAYMENT.CAPTURE.REVERSED",
  "CUSTOMER.DISPUTE.CREATED",
  "CUSTOMER.DISPUTE.UPDATED",
  "CUSTOMER.DISPUTE.RESOLVED",
  "PAYMENT.PAYOUTS-ITEM.SUCCEEDED",
  "PAYMENT.PAYOUTS-ITEM.FAILED",
  "PAYMENT.PAYOUTS-ITEM.BLOCKED",
  "PAYMENT.PAYOUTS-ITEM.CANCELED",
  "PAYMENT.PAYOUTS-ITEM.DENIED",
  "PAYMENT.PAYOUTS-ITEM.HELD",
  "PAYMENT.PAYOUTS-ITEM.REFUNDED",
  "PAYMENT.PAYOUTS-ITEM.RETURNED",
  "PAYMENT.PAYOUTS-ITEM.UNCLAIMED"
] as const;

const webhookListSchema = z.object({
  webhooks: z.array(z.object({
    id: z.string(),
    url: z.string(),
    event_types: z.array(z.object({ name: z.string() })).default([])
  })).default([])
});

/** GET /v1/notifications/webhooks — webhooks registered on this PayPal app (current mode). */
export async function listPayPalWebhooks() {
  const result = await paypalRequest("/v1/notifications/webhooks", webhookListSchema, { method: "GET" });
  return result.webhooks;
}

/**
 * Verify a webhook delivery with PayPal's verify-webhook-signature API.
 * The raw body is embedded unchanged: re-serializing parsed JSON can alter it and break verification.
 */
export async function verifyPayPalWebhook(headers: Headers, rawBody: string) {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;
  if (!webhookId) throw new Error("PAYPAL_WEBHOOK_ID is not configured.");
  const fields = {
    auth_algo: headers.get("paypal-auth-algo"),
    cert_url: headers.get("paypal-cert-url"),
    transmission_id: headers.get("paypal-transmission-id"),
    transmission_sig: headers.get("paypal-transmission-sig"),
    transmission_time: headers.get("paypal-transmission-time")
  };
  if (Object.values(fields).some((value) => !value)) return false;
  const body = `{${Object.entries({ ...fields, webhook_id: webhookId })
    .map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`)
    .join(",")},"webhook_event":${rawBody}}`;
  const result = await paypalRequest("/v1/notifications/verify-webhook-signature", verifySchema, { method: "POST", body });
  return result.verification_status === "SUCCESS";
}

export const paypalWebhookEventSchema = z.object({
  id: z.string().min(1),
  event_type: z.string().min(1),
  resource_type: z.string().optional(),
  resource: z.object({
    id: z.string().optional(),
    dispute_id: z.string().optional(),
    status: z.string().optional(),
    amount: moneySchema.optional(),
    custom_id: z.string().optional(),
    supplementary_data: z.object({ related_ids: z.object({ order_id: z.string().optional() }).optional() }).optional(),
    links: z.array(z.object({ rel: z.string(), href: z.string() })).optional(),
    payout_item_id: z.string().optional()
  }).passthrough()
});

export type PayPalWebhookEvent = z.infer<typeof paypalWebhookEventSchema>;

const refundSchema = z.object({
  id: z.string(),
  status: z.string(),
  amount: moneySchema.optional(),
  status_details: z.object({ reason: z.string().optional() }).optional(),
  links: z.array(z.object({ rel: z.string(), href: z.string() })).optional()
});

export type PayPalRefund = z.infer<typeof refundSchema>;

/** Refund (part of) a capture. Idempotent per requestId. */
export async function refundPayPalCapture(captureId: string, amountCents: number, currency: string, requestId: string, customId: string) {
  return paypalRequest(`/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, refundSchema, {
    method: "POST",
    body: JSON.stringify({ amount: { value: centsToPayPalValue(amountCents), currency_code: currency.toUpperCase() }, custom_id: customId.slice(0, 127) }),
    requestId
  });
}

export async function getPayPalRefund(refundId: string) {
  return paypalRequest(`/v2/payments/refunds/${encodeURIComponent(refundId)}`, refundSchema, { method: "GET" });
}

/** PayPal refund status → the lowercase status vocabulary the refund records already use (Stripe's). */
export function normalizePayPalRefundStatus(status: string) {
  switch (status) {
    case "COMPLETED": return "succeeded";
    case "FAILED": return "failed";
    case "CANCELLED": return "canceled";
    default: return "pending";
  }
}

const disputeSchema = z.object({
  dispute_id: z.string(),
  create_time: z.string().optional(),
  update_time: z.string().optional(),
  disputed_transactions: z.array(z.object({
    seller_transaction_id: z.string().optional(),
    custom: z.string().optional(),
    invoice_number: z.string().optional()
  }).passthrough()).optional(),
  reason: z.string().optional(),
  status: z.string(),
  dispute_amount: moneySchema.optional(),
  dispute_outcome: z.object({ outcome_code: z.string().optional(), amount_refunded: moneySchema.optional() }).optional(),
  dispute_life_cycle_stage: z.string().optional(),
  dispute_channel: z.string().optional(),
  seller_response_due_date: z.string().optional()
}).passthrough();

export type PayPalDisputeDetails = z.infer<typeof disputeSchema>;

/** GET /v1/customer/disputes/{id} — the source of truth for every dispute webhook. */
export async function getPayPalDisputeDetails(disputeId: string) {
  return paypalRequest(`/v1/customer/disputes/${encodeURIComponent(disputeId)}`, disputeSchema, { method: "GET" });
}

const disputeListSchema = z.object({
  items: z.array(z.object({ dispute_id: z.string(), status: z.string().optional(), create_time: z.string().optional() }).passthrough()).optional()
});

/** Disputes PayPal has on file for one capture (seller transaction id). Newest first. */
export async function listPayPalDisputesForCapture(captureId: string) {
  const list = await paypalRequest(`/v1/customer/disputes?disputed_transaction_id=${encodeURIComponent(captureId)}`, disputeListSchema, { method: "GET" });
  return [...(list.items ?? [])].sort((a, b) => (b.create_time ?? "").localeCompare(a.create_time ?? ""));
}

/** Health check: can we get an OAuth token with the configured client id + secret for this environment? */
export async function checkPayPalCredentials() {
  try {
    await getAccessToken();
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Unknown PayPal error." };
  }
}

// ---------------------------------------------------------------------------------------------
// PayPal Payouts (vendor payouts for orders the customer paid with PayPal / Venmo / Pay Later).
// Requires Payouts to be enabled on the PayPal business account.

const payoutItemSchema = z.object({
  payout_item_id: z.string(),
  transaction_id: z.string().optional(),
  transaction_status: z.string().optional(),
  payout_batch_id: z.string().optional(),
  payout_item: z.object({ sender_item_id: z.string().optional(), receiver: z.string().optional() }).passthrough().optional(),
  errors: z.object({ name: z.string().optional(), message: z.string().optional() }).passthrough().optional()
}).passthrough();

const payoutBatchSchema = z.object({
  batch_header: z.object({
    payout_batch_id: z.string(),
    batch_status: z.string().optional(),
    sender_batch_header: z.object({ sender_batch_id: z.string().optional() }).passthrough().optional()
  }).passthrough(),
  items: z.array(payoutItemSchema).optional()
}).passthrough();

export type PayPalPayoutItem = z.infer<typeof payoutItemSchema>;

/**
 * Send one payout. senderBatchId must be unique per attempt: PayPal rejects a repeated
 * sender_batch_id (duplicate protection), and it is also used as the PayPal-Request-Id.
 */
export async function createPayPalPayout(input: {
  senderBatchId: string;
  senderItemId: string;
  amountCents: number;
  currency: string;
  wallet: "PAYPAL" | "VENMO";
  receiver: string;
  note: string;
}) {
  const body = {
    sender_batch_header: {
      sender_batch_id: input.senderBatchId,
      email_subject: "You have a payout from GramerBazaar",
      email_message: input.note
    },
    items: [{
      recipient_type: input.wallet === "VENMO" ? "USER_HANDLE" : "EMAIL",
      recipient_wallet: input.wallet === "VENMO" ? "Venmo" : "PAYPAL",
      receiver: input.wallet === "VENMO" ? input.receiver.replace(/^@/, "") : input.receiver,
      amount: { value: centsToPayPalValue(input.amountCents), currency: input.currency.toUpperCase() },
      note: input.note.slice(0, 4000),
      sender_item_id: input.senderItemId
    }]
  };
  return paypalRequest("/v1/payments/payouts", payoutBatchSchema, { method: "POST", body: JSON.stringify(body), requestId: input.senderBatchId });
}

export async function getPayPalPayoutBatch(payoutBatchId: string) {
  return paypalRequest(`/v1/payments/payouts/${encodeURIComponent(payoutBatchId)}`, payoutBatchSchema, { method: "GET" });
}

export async function getPayPalPayoutItem(payoutItemId: string) {
  return paypalRequest(`/v1/payments/payouts-item/${encodeURIComponent(payoutItemId)}`, payoutItemSchema, { method: "GET" });
}

/** PayPal payout item status → our outcome. */
export function classifyPayoutItemStatus(status: string | undefined): "SUCCEEDED" | "FAILED" | "PENDING" {
  switch (status) {
    case "SUCCESS": return "SUCCEEDED";
    case "FAILED":
    case "RETURNED":
    case "BLOCKED":
    case "DENIED":
    case "REFUNDED":
    case "REVERSED":
    case "CANCELED":
      return "FAILED";
    default:
      // NEW, PENDING, ONHOLD, UNCLAIMED (recipient has 30 days to claim)
      return "PENDING";
  }
}
