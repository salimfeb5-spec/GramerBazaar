import assert from "node:assert/strict";
import { test } from "node:test";
import { settlePayPalOrder } from "./paypal-checkout";
import { PaymentVerificationError } from "./order-payment-completion";

test("a PayPal order for a different checkout can never settle this order", async () => {
  await assert.rejects(
    settlePayPalOrder("ord_mine", {
      id: "PP-1",
      status: "COMPLETED",
      purchase_units: [{ custom_id: "ord_someone_else", payments: { captures: [{ id: "CAP-1", status: "COMPLETED", amount: { currency_code: "USD", value: "10.00" } }] } }]
    }, "PAYPAL"),
    PaymentVerificationError
  );
  await assert.rejects(settlePayPalOrder("ord_mine", { id: "PP-2", status: "COMPLETED" }, "VENMO"), PaymentVerificationError);
});

test("an approved-but-uncaptured order stays pending", async () => {
  const result = await settlePayPalOrder("ord_mine", { id: "PP-3", status: "APPROVED", purchase_units: [{ custom_id: "ord_mine" }] }, "PAYPAL");
  assert.equal(result.state, "PENDING");
});
