import { test } from "node:test";
import assert from "node:assert/strict";
import { PROMO_BADGES, parsePromoBadgeInput, promoBadgeLabel, promoBadgeLabels } from "@/lib/promo-badge";
import { bankStatusWhere, vendorBankStatus } from "@/lib/bank-account-status";
import { stripeRedirectUrl } from "@/lib/stripe-connect-client";

test("promo badge input: none, keep, valid, invalid", () => {
  assert.equal(parsePromoBadgeInput(undefined), undefined);
  assert.equal(parsePromoBadgeInput("NONE"), null);
  assert.equal(parsePromoBadgeInput(""), null);
  assert.equal(parsePromoBadgeInput(null), null);
  assert.equal(parsePromoBadgeInput("BLACK_FRIDAY"), "BLACK_FRIDAY");
  assert.equal(parsePromoBadgeInput("75% Offer"), "invalid");
});

test("promo badge labels match the requested options", () => {
  assert.deepEqual(PROMO_BADGES.map((badge) => promoBadgeLabels[badge]), ["Clearance", "20% Offer", "30% Offer", "50% Offer", "Black Friday", "Christmas Offer", "Thanksgiving Offer"]);
  assert.equal(promoBadgeLabel(null), undefined);
  assert.equal(promoBadgeLabel("OFFER_50"), "50% Offer");
});

test("bank status: connected only when Stripe payouts are enabled", () => {
  assert.equal(vendorBankStatus({ stripeAccountId: null, stripePayoutsEnabled: false }), "NOT_CONNECTED");
  assert.equal(vendorBankStatus({ stripeAccountId: "acct_1", stripePayoutsEnabled: false }), "INCOMPLETE");
  assert.equal(vendorBankStatus({ stripeAccountId: "acct_1", stripePayoutsEnabled: true }), "CONNECTED");
  assert.deepEqual(bankStatusWhere("connected"), { stripeAccountId: { not: null }, stripePayoutsEnabled: true });
});

test("only real https Stripe pages are opened", () => {
  assert.equal(stripeRedirectUrl({ url: "https://connect.stripe.com/setup/e/acct_1/x" }), "https://connect.stripe.com/setup/e/acct_1/x");
  assert.equal(stripeRedirectUrl({ url: "https://connect.stripe.com.evil.test/x" }), null);
  assert.equal(stripeRedirectUrl({ url: "http://connect.stripe.com/x" }), null);
  assert.equal(stripeRedirectUrl(null), null);
});
