import { test } from "node:test";
import assert from "node:assert/strict";
import { isCjFulfillableOrder } from "@/lib/cj/orders";

test("CJ order creation: paid orders and live cash-on-delivery orders only", () => {
  assert.equal(isCjFulfillableOrder({ paymentStatus: "PAID", status: "PENDING", paymentMethod: "STRIPE" }), true);
  assert.equal(isCjFulfillableOrder({ paymentStatus: "PENDING", status: "PENDING", paymentMethod: "CASH_ON_DELIVERY" }), true);
  assert.equal(isCjFulfillableOrder({ paymentStatus: "PENDING", status: "PENDING", paymentMethod: "STRIPE" }), false, "unpaid online order");
  assert.equal(isCjFulfillableOrder({ paymentStatus: "PENDING", status: "CANCELLED", paymentMethod: "CASH_ON_DELIVERY" }), false);
  assert.equal(isCjFulfillableOrder({ paymentStatus: "FAILED", status: "PENDING", paymentMethod: "CASH_ON_DELIVERY" }), false);
  assert.equal(isCjFulfillableOrder({ paymentStatus: "PAID", status: "REFUNDED", paymentMethod: "STRIPE" }), false);
});
