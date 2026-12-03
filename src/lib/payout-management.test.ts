import assert from "node:assert/strict";
import { test } from "node:test";
import { holdCutoff, pastHoldPeriod, paymentDetailLabel, payoutStatusLabel, DEFAULT_PAYOUT_SETTINGS } from "./payout-management";

test("default startup configuration: manual release, auto release off", () => {
  assert.equal(DEFAULT_PAYOUT_SETTINGS.autoRelease, false);
  assert.equal(DEFAULT_PAYOUT_SETTINGS.holdDays, 7);
  assert.equal(DEFAULT_PAYOUT_SETTINGS.minimumAmount, 0);
});

test("workflow labels: Payment received → Awaiting admin release → Paid to vendor", () => {
  assert.equal(payoutStatusLabel("HELD"), "Payment received");
  assert.equal(payoutStatusLabel("READY"), "Awaiting admin release");
  assert.equal(payoutStatusLabel("TRANSFERRED"), "Paid to vendor");
  assert.equal(payoutStatusLabel("READY", "PROCESSING"), "Release in progress");
});

test("payment method shows the wallet the customer used", () => {
  assert.equal(paymentDetailLabel("apple_pay", "STRIPE"), "Apple Pay");
  assert.equal(paymentDetailLabel("google_pay", "STRIPE"), "Google Pay");
  assert.equal(paymentDetailLabel("card", "STRIPE"), "Card");
  assert.equal(paymentDetailLabel(null, "STRIPE"), "Card (Stripe)");
  assert.equal(paymentDetailLabel("venmo", "VENMO"), "Venmo");
  assert.equal(paymentDetailLabel(null, "PAYLATER"), "PayPal Pay Later");
});

test("hold period cutoff", () => {
  const now = new Date("2026-11-20T00:00:00Z");
  assert.equal(holdCutoff({ holdDays: 7 }, now).toISOString(), "2026-11-13T00:00:00.000Z");
  assert.equal(holdCutoff({ holdDays: 0 }, now).toISOString(), now.toISOString());
  assert.deepEqual(pastHoldPeriod(now), { OR: [{ paidAt: { lte: now } }, { paidAt: null, createdAt: { lte: now } }] });
});

test("Stripe webhook setup lists every event the webhook route handles", async () => {
  const { readFile } = await import("node:fs/promises");
  const { STRIPE_ACCOUNT_EVENTS, STRIPE_CONNECT_EVENTS, sameWebhookUrl } = await import("./stripe-webhook-setup");
  const source = await readFile(new URL("../app/api/stripe/webhook/route.ts", import.meta.url), "utf8");
  const handled = new Set([...source.matchAll(/event\.type === "([a-z_.]+)"/g)].map((match) => match[1]));
  const listed = new Set<string>([...STRIPE_ACCOUNT_EVENTS, ...STRIPE_CONNECT_EVENTS]);
  for (const name of handled) assert.ok(listed.has(name), `${name} handled but not listed`);
  for (const name of listed) assert.ok(handled.has(name) || name.startsWith("payout."), `${name} listed but not handled`);
  assert.equal(sameWebhookUrl("https://gramerbazaar.com/api/stripe/webhook/", "https://WWW.gramerbazaar.com/api/stripe/webhook"), true);
  assert.equal(sameWebhookUrl("https://gramerbazaar.com/?amk_stripe_webhook=1", "https://gramerbazaar.com/api/stripe/webhook"), false);
});
