import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  capturePayPalOrder,
  centsToPayPalValue,
  classifyPayoutItemStatus,
  PAYPAL_WEBHOOK_EVENTS,
  createPayPalOrder,
  paymentSourceProvider,
  payPalValueToCents,
  verifyPayPalWebhook
} from "./paypal";
import { paymentStatusLabel, paymentTransactionReference } from "./payment-methods";
import { payoutDestinationFor, resolvePayoutRoute, resolveVendorPayoutMethod } from "./payout-routing";
import { vendorSupportsPayPal } from "./vendor-payment-capability";
import { refundablePayment } from "./payment-refunds";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

process.env.PAYPAL_CLIENT_ID = "test-client";
process.env.PAYPAL_CLIENT_SECRET = "test-secret";
process.env.PAYPAL_WEBHOOK_ID = "WH-123";

type Call = { url: string; init: RequestInit | undefined };
function mockFetch(handler: (call: Call) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const call = { url, init };
    calls.push(call);
    if (url.endsWith("/v1/oauth2/token")) return Response.json({ access_token: "token", expires_in: 3600 });
    const { status, body } = handler(call);
    return Response.json(body, { status });
  };
  return calls;
}

test("money conversions are exact and reject malformed values", () => {
  assert.equal(centsToPayPalValue(0), "0.00");
  assert.equal(centsToPayPalValue(5), "0.05");
  assert.equal(centsToPayPalValue(123456), "1234.56");
  assert.equal(payPalValueToCents("1234.56"), 123456);
  assert.equal(payPalValueToCents("10"), 1000);
  assert.equal(payPalValueToCents("10.5"), 1050);
  assert.equal(payPalValueToCents("-1.00"), null);
  assert.equal(payPalValueToCents("1.234"), null);
  assert.throws(() => centsToPayPalValue(1.5));
});

test("payment source distinguishes Venmo from PayPal", () => {
  assert.equal(paymentSourceProvider({ id: "X", status: "COMPLETED", payment_source: { venmo: {} } }), "VENMO");
  assert.equal(paymentSourceProvider({ id: "X", status: "COMPLETED", payment_source: { paypal: {} } }), "PAYPAL");
  assert.equal(paymentSourceProvider({ id: "X", status: "COMPLETED" }), null);
});

test("PayPal order carries the order id and itemizes only when lines add up", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const calls = mockFetch(({ init }) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return { status: 201, body: { id: "PP-1", status: "CREATED" } };
  });
  const created = await createPayPalOrder({
    orderId: "ord_1", orderNumber: "MBA-1", totalCents: 2599, shippingCents: 599, taxCents: 0,
    items: [{ name: "Mug", quantity: 2, unitCents: 1000 }], fundingSource: "PAYPAL"
  });
  assert.equal(created.id, "PP-1");
  const orderCall = calls.find((call) => call.url.endsWith("/v2/checkout/orders"));
  assert.equal(new Headers(orderCall?.init?.headers).get("PayPal-Request-Id"), "create-ord_1");
  const unit = (bodies[0].purchase_units as Array<Record<string, unknown>>)[0];
  assert.equal(unit.custom_id, "ord_1");
  assert.equal((unit.amount as { value: string }).value, "25.99");
  assert.ok(Array.isArray(unit.items));

  await createPayPalOrder({
    orderId: "ord_2", orderNumber: "MBA-2", totalCents: 2600, shippingCents: 599, taxCents: 0,
    items: [{ name: "Mug", quantity: 2, unitCents: 1000 }], fundingSource: "VENMO"
  });
  const second = (bodies[1].purchase_units as Array<Record<string, unknown>>)[0];
  assert.equal(second.items, undefined, "mismatched lines must not be itemized");
});

test("an already-captured order is re-read instead of failing", async () => {
  mockFetch(({ url, init }) => {
    if (url.endsWith("/capture") && init?.method === "POST") {
      return { status: 422, body: { name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_ALREADY_CAPTURED" }] } };
    }
    return { status: 200, body: { id: "PP-1", status: "COMPLETED" } };
  });
  const order = await capturePayPalOrder("PP-1");
  assert.equal(order.status, "COMPLETED");
});

test("webhook verification embeds the raw event and requires SUCCESS", async () => {
  let sent = "";
  mockFetch(({ init }) => {
    sent = String(init?.body);
    return { status: 200, body: { verification_status: sent.includes('"webhook_id":"WH-123"') ? "SUCCESS" : "FAILURE" } };
  });
  const raw = '{"id":"WH-EVT","event_type":"PAYMENT.CAPTURE.COMPLETED","resource":{"amount":{"value":"10.10"}}}';
  const headers = new Headers({
    "paypal-auth-algo": "SHA256withRSA",
    "paypal-cert-url": "https://api.paypal.com/cert",
    "paypal-transmission-id": "t1",
    "paypal-transmission-sig": "sig",
    "paypal-transmission-time": "2026-11-19T00:00:00Z"
  });
  assert.equal(await verifyPayPalWebhook(headers, raw), true);
  assert.ok(sent.endsWith(`"webhook_event":${raw}}`), "raw body must be forwarded unchanged");
  assert.doesNotThrow(() => JSON.parse(sent));
  assert.equal(await verifyPayPalWebhook(new Headers(), raw), false, "missing PayPal headers are rejected");
});

test("payment labels and payout routing", () => {
  assert.equal(paymentStatusLabel({ paymentStatus: "PAID", paymentMethod: "PAYPAL", paymentProvider: "PAYPAL" }), "Paid by PayPal");
  assert.equal(paymentStatusLabel({ paymentStatus: "PAID", paymentMethod: "VENMO", paymentProvider: "VENMO" }), "Paid by Venmo");
  assert.equal(paymentStatusLabel({ paymentStatus: "PAID", paymentMethod: "STRIPE", paymentProvider: "STRIPE" }), "Paid by Stripe");
  assert.equal(paymentStatusLabel({ paymentStatus: "PAID", paymentMethod: "STRIPE" }), "Paid by Stripe");
  assert.equal(paymentStatusLabel({ paymentStatus: "PENDING", paymentMethod: "CASH_ON_DELIVERY", paymentProvider: null }), "Cash on delivery (due at delivery)");
  assert.equal(paymentTransactionReference({ paymentTransactionId: null, stripePaymentIntentId: "pi_1" }), "pi_1");
  const vendor = { stripeAccountId: "acct_1", paypalEmail: "s@example.com", venmoUsername: null };
  assert.equal(payoutDestinationFor("STRIPE", vendor), "acct_1");
  assert.equal(payoutDestinationFor("PAYPAL", vendor), "s@example.com");
  assert.equal(payoutDestinationFor("VENMO", { ...vendor, venmoUsername: "shop-1" }), "@shop-1");
});

test("payout routing: each order is paid out on the processor that collected it", () => {
  const card = { paymentProvider: "STRIPE" as const, paymentMethod: "STRIPE" };
  const paypal = { paymentProvider: "PAYPAL" as const, paymentMethod: "PAYPAL" };
  const venmo = { paymentProvider: "VENMO" as const, paymentMethod: "VENMO" };
  const payLater = { paymentProvider: "PAYPAL" as const, paymentMethod: "PAYLATER" };
  const stripeOnly = { stripeAccountId: "acct_9", paypalEmail: null, venmoUsername: null };
  const withPayPal = { stripeAccountId: "acct_9", paypalEmail: "p@x.com", venmoUsername: "shop-1", payoutMethod: null };
  const choosesVenmo = { ...withPayPal, payoutMethod: "VENMO" as const };
  const stripeRoute = { payoutMethod: "STRIPE", payoutProvider: "STRIPE_CONNECT", payoutDestination: "acct_9" };
  const paypalRoute = { payoutMethod: "PAYPAL", payoutProvider: "PAYPAL_PAYOUTS", payoutDestination: "p@x.com" };

  assert.deepEqual(resolvePayoutRoute(withPayPal, card), stripeRoute);
  assert.deepEqual(resolvePayoutRoute(withPayPal, paypal), paypalRoute);
  assert.deepEqual(resolvePayoutRoute(withPayPal, venmo), paypalRoute);
  assert.deepEqual(resolvePayoutRoute(withPayPal, payLater), paypalRoute);
  assert.deepEqual(resolvePayoutRoute(choosesVenmo, paypal), { payoutMethod: "VENMO", payoutProvider: "PAYPAL_PAYOUTS", payoutDestination: "@shop-1" });
  // PayPal account removed after the order was paid → Stripe Connect so the payout is never stuck.
  assert.deepEqual(resolvePayoutRoute(stripeOnly, paypal), stripeRoute);
  assert.equal(resolveVendorPayoutMethod(stripeOnly), "STRIPE");
  assert.equal(resolveVendorPayoutMethod(choosesVenmo), "VENMO");
});

test("PayPal checkout requires a verified PayPal account for the vendor", () => {
  assert.equal(vendorSupportsPayPal({ paypalEmail: "p@x.com", paypalVerifiedAt: new Date() }), true);
  assert.equal(vendorSupportsPayPal({ paypalEmail: "p@x.com", paypalVerifiedAt: null }), false);
  assert.equal(vendorSupportsPayPal({ paypalEmail: null, paypalVerifiedAt: new Date() }), false);
  assert.equal(vendorSupportsPayPal(null), false);
});

test("PayPal payout item statuses", () => {
  assert.equal(classifyPayoutItemStatus("SUCCESS"), "SUCCEEDED");
  for (const status of ["FAILED", "RETURNED", "BLOCKED", "DENIED", "REFUNDED", "REVERSED", "CANCELED"]) assert.equal(classifyPayoutItemStatus(status), "FAILED");
  for (const status of ["PENDING", "ONHOLD", "UNCLAIMED", undefined]) assert.equal(classifyPayoutItemStatus(status), "PENDING");
});

test("refunds go back through the provider that collected the payment", () => {
  assert.deepEqual(refundablePayment({ paymentStatus: "PAID", paymentProvider: "STRIPE", paymentTransactionId: "pi_1", stripePaymentIntentId: "pi_1" }), { provider: "STRIPE", reference: "pi_1" });
  assert.deepEqual(refundablePayment({ paymentStatus: "PAID", paymentProvider: "VENMO", paymentTransactionId: "CAP-9", stripePaymentIntentId: null }), { provider: "VENMO", reference: "CAP-9" });
  assert.equal(refundablePayment({ paymentStatus: "PENDING", paymentProvider: "PAYPAL", paymentTransactionId: "CAP-9", stripePaymentIntentId: null }), null);
  assert.equal(refundablePayment({ paymentStatus: "PAID", paymentProvider: null, paymentTransactionId: null, stripePaymentIntentId: null }), null);
});

test("client id and environment come from the Vercel variables", async () => {
  const { getPayPalClientId, getPayPalEnvironment, isPayPalConfigured } = await import("./paypal");
  const saved = { id: process.env.PAYPAL_CLIENT_ID, pub: process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID, env: process.env.PAYPAL_ENV, vercel: process.env.VERCEL_ENV };
  delete process.env.PAYPAL_CLIENT_ID;
  process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID = "public-id";
  assert.equal(getPayPalClientId(), "public-id");
  assert.equal(isPayPalConfigured(), true);
  delete process.env.PAYPAL_ENV;
  process.env.VERCEL_ENV = "production";
  assert.equal(getPayPalEnvironment(), "live");
  process.env.VERCEL_ENV = "preview";
  assert.equal(getPayPalEnvironment(), "sandbox");
  process.env.PAYPAL_ENV = "live";
  assert.equal(getPayPalEnvironment(), "live");
  process.env.PAYPAL_ENV = "sandbox";
  process.env.VERCEL_ENV = "production";
  assert.equal(getPayPalEnvironment(), "sandbox");
  process.env.PAYPAL_CLIENT_ID = saved.id ?? "test-client";
  if (saved.pub === undefined) delete process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID; else process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID = saved.pub;
  if (saved.env === undefined) delete process.env.PAYPAL_ENV; else process.env.PAYPAL_ENV = saved.env;
  if (saved.vercel === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = saved.vercel;
});

test("Pay Later is labelled as PayPal", async () => {
  const { paymentStatusLabel, paymentMethodLabel, isPayPalMethod } = await import("./payment-methods");
  assert.equal(isPayPalMethod("PAYLATER"), true);
  assert.equal(paymentMethodLabel("PAYLATER"), "PayPal Pay Later");
  assert.equal(paymentStatusLabel({ paymentStatus: "PAID", paymentMethod: "PAYLATER", paymentProvider: "PAYPAL" }), "Paid by PayPal (Pay Later)");
});

test("PAYPAL_WEBHOOK_EVENTS matches the events the webhook route handles", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../app/api/paypal/webhook/route.ts", import.meta.url), "utf8");
  const handled = [...source.matchAll(/case "([A-Z0-9_.-]+)":/g)].map((match) => match[1]).sort();
  assert.deepEqual([...PAYPAL_WEBHOOK_EVENTS].sort(), handled);
});
