import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { codLineProblem, normaliseReference } from "@/lib/cod-rules";
import { gatewayRows, GATEWAY_INTEGRATION_BUILT, credentialPresence } from "@/lib/payment-settings";

const read = (file: string) => readFileSync(file, "utf8");
const order = (over: Record<string, unknown> = {}) => ({ orderNumber: "GB-1", paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: "RETURN_WINDOW_ACTIVE", total: 1560, currency: "BDT", settled: false, ...over }) as never;
const line = (over: Record<string, unknown> = {}) => ({ orderNumber: "GB-1", amountCollected: 1560, courierCharges: 75.6, amountReceived: 1484.4, ...over }) as never;

test("COD line: full COD amount, received = collected − charges", () => {
  assert.equal(codLineProblem(line(), order()), null);
  assert.match(String(codLineProblem(line({ amountCollected: 1500, amountReceived: 1424.4 }), order())), /full COD amount ৳1560\.00/);
  assert.match(String(codLineProblem(line({ amountReceived: 1500 }), order())), /amount received must equal/);
  assert.match(String(codLineProblem(line({ courierCharges: 2000, amountReceived: -440 }), order())), /positive amount|higher than/);
  assert.match(String(codLineProblem(line({ amountCollected: 1560.555 }), order())), /2 decimals/);
});

test("COD line: only unpaid, shipped/delivered COD orders in BDT, never twice", () => {
  assert.match(String(codLineProblem(line(), null)), /not found/);
  assert.match(String(codLineProblem(line(), order({ paymentMethod: "PAYPAL" }))), /not a Cash on Delivery/);
  assert.match(String(codLineProblem(line(), order({ paymentStatus: "PAID" }))), /not waiting for payment/);
  assert.match(String(codLineProblem(line(), order({ settled: true }))), /already in a courier settlement/);
  for (const status of ["PENDING", "CONFIRMED", "PROCESSING", "CANCELLED", "REFUNDED"]) assert.match(String(codLineProblem(line(), order({ status }))), /only shipped or delivered/);
  for (const status of ["SHIPPED", "DELIVERED", "DELIVERY_PENDING_CONFIRMATION", "RETURN_WINDOW_ACTIVE"]) assert.equal(codLineProblem(line(), order({ status })), null);
  assert.equal(normaliseReference("  inv  2026-01 "), "INV 2026-01");
});

test("payment settings: COD active, bKash / SSLCommerz disabled and not configured without env", () => {
  const rows = gatewayRows({ bkashEnabled: false, sslcommerzEnabled: false }, {});
  assert.deepEqual(rows.map((row) => [row.method, row.status, row.connection]), [["COD", "Active", "Ready"], ["BKASH", "Disabled", "Not configured"], ["SSLCOMMERZ", "Disabled", "Not configured"]]);
  const withEnv = gatewayRows({ bkashEnabled: true, sslcommerzEnabled: true }, { BKASH_APP_KEY: "x", BKASH_APP_SECRET: "x", BKASH_USERNAME: "x", BKASH_PASSWORD: "x", SSLCOMMERZ_STORE_ID: "x", SSLCOMMERZ_STORE_PASSWORD: "x" });
  assert.deepEqual(withEnv.slice(1).map((row) => [row.status, row.connection]), [["Disabled", "Credentials set — integration not built"], ["Disabled", "Credentials set — integration not built"]], "cannot be active until the integration exists");
  assert.deepEqual(GATEWAY_INTEGRATION_BUILT, { BKASH: false, SSLCOMMERZ: false });
  assert.deepEqual(credentialPresence({ BKASH_APP_KEY: "secret" }).bkash, { BKASH_APP_KEY: true, BKASH_APP_SECRET: false, BKASH_USERNAME: false, BKASH_PASSWORD: false });
});

test("wiring: delivered never marks paid; confirmation is the only COD payment path; Master Admin only", () => {
  const cod = read("src/lib/cod-settlement.ts") + read("src/lib/cod-rules.ts");
  assert.match(cod, /paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: \{ in: \[\.\.\.COD_SETTLEABLE_STATUSES\] \}/);
  assert.match(cod, /updateMany\(\{ where: \{ id: settlement\.id, status: "RECORDED" \}/);
  assert.match(cod, /const shipping = \{ vendorShipping: false \}/);
  for (const file of ["src/lib/shipment-delivery-workflow.ts", "src/lib/order-payout-workflow.ts"]) assert.doesNotMatch(read(file), /paymentStatus: "PAID"[^\n]*data|data: \{[^}]*paymentStatus: "PAID"/, file);
  assert.match(read("src/app/api/stripe/webhook/route.ts"), /if \(order\.paymentMethod === "CASH_ON_DELIVERY"\) throw new Error/);
  assert.match(read("src/lib/order-payment-completion.ts"), /if \(!isPayPalMethod\(order\.paymentMethod\)\)/);
  assert.match(read("src/app/api/admin/cod-settlements/route.ts"), /guardPaymentAdmin\(request, "cod-settlement", \{ masterOnly: true \}\)/);
  assert.match(read("src/app/api/admin/payment-settings/route.ts"), /guardPaymentAdmin\(request, "payment-settings", \{ masterOnly: true \}\)/);
  assert.match(read("src/app/admin/cod-settlements/page.tsx"), /requireAdmin\(\{ owner: true \}\)/);
  assert.match(read("src/lib/admin-roles.ts"), /"\/admin\/cod-settlements"/);
  // No credential fields anywhere in the settings API or model.
  assert.doesNotMatch(read("src/app/api/admin/payment-settings/route.ts"), /appKey|appSecret|password|storePassword/i);
  assert.doesNotMatch(read("prisma/schema.prisma").split("model PaymentGatewaySettings")[1].split("}")[0], /Key|Secret|Password|StoreId/);
});
