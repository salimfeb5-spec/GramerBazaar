import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import routerContext from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { VendorPaymentInformation } from "../src/components/VendorPaymentInformation.tsx";
import { syncConnectedVendorAccount } from "../src/lib/stripe-connect.ts";
import { prisma } from "../src/lib/prisma.ts";

function render(props) {
  return renderToStaticMarkup(React.createElement(
    routerContext.AppRouterContext.Provider,
    { value: { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} } },
    React.createElement(VendorPaymentInformation, props)
  ));
}

test("Stripe setup displays onboarding and connected states without bank fields", () => {
  const initial = render({ maskedAccountId: null, payoutsEnabled: false, detailsSubmitted: false });
  assert.match(initial, /Not connected/);
  assert.match(initial, /Not submitted/);
  assert.match(initial, /Connect with Stripe/);
  const pending = render({ maskedAccountId: "acct_****1234", payoutsEnabled: false, detailsSubmitted: true });
  assert.match(pending, /Pending/);
  assert.match(pending, /Continue Stripe onboarding/);
  const connected = render({ maskedAccountId: "acct_****1234", payoutsEnabled: true, detailsSubmitted: true });
  assert.match(connected, /Manage Stripe Account/);
  assert.match(connected, /Completed/);
  assert.match(connected, /acct_\*\*\*\*1234/);
  for (const html of [initial, pending, connected]) {
    assert.doesNotMatch(html, /Account Holder Name|Bank Name|Bank Account Number|Routing Number\s*\*/);
    // Only the optional PayPal email / Venmo username inputs exist; never bank or routing number inputs.
    assert.doesNotMatch(html, /name="(accountNumber|routingNumber|bankName|accountHolderName)"/i);
  }
  // Sellers can connect Stripe while their shop is still under review (vendor join flow).
});

test("Stripe account synchronization stores only account and status metadata", async () => {
  const findUnique = prisma.vendor.findUnique;
  const update = prisma.vendor.update;
  let written;
  prisma.vendor.findUnique = async () => ({ id: "vendor-test" });
  prisma.vendor.update = async ({ data }) => { written = data; return data; };
  try {
    await syncConnectedVendorAccount({
      id: "acct_1234",
      payouts_enabled: true,
      charges_enabled: false,
      details_submitted: true,
      external_accounts: { data: [{ bank_name: "Private bank", last4: "1234" }] }
    }, "vendor-test");
    assert.equal(written.stripeAccountId, "acct_1234");
    assert.equal(written.stripePayoutsEnabled, true);
    assert.equal(written.stripeAccountStatus, "ACTIVE");
    assert.deepEqual(Object.keys(written).sort(), [
      "stripeAccountId", "stripeAccountStatus", "stripeChargesEnabled",
      "stripeDetailsSubmitted", "stripePayoutsEnabled", "stripeStatusSyncedAt"
    ]);
  } finally {
    prisma.vendor.findUnique = findUnique;
    prisma.vendor.update = update;
  }
});
