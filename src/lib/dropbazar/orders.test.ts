import { test } from "node:test";
import assert from "node:assert/strict";
import { isDropbazarForwardable, localBdPhone, mapDropbazarStatus } from "@/lib/dropbazar/orders";

test("orders: phone normalised to 01XXXXXXXXX", () => {
  assert.equal(localBdPhone("+880 1712-345678"), "01712345678");
  assert.equal(localBdPhone("8801712345678"), "01712345678");
  assert.equal(localBdPhone("01712345678"), "01712345678");
  assert.equal(localBdPhone("0212345678"), null);
});

test("orders: only live cash-on-delivery orders are forwarded", () => {
  assert.equal(isDropbazarForwardable({ paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: "PENDING" }), true);
  assert.equal(isDropbazarForwardable({ paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: "CANCELLED" }), false);
  assert.equal(isDropbazarForwardable({ paymentMethod: "STRIPE", paymentStatus: "PAID", status: "PAID" }), false);
});

test("orders: DropBazar statuses map to supplier-order states", () => {
  assert.equal(mapDropbazarStatus("placed"), "SENT");
  assert.equal(mapDropbazarStatus("processing", "packed"), "PROCESSING");
  assert.equal(mapDropbazarStatus("shipped"), "SHIPPED");
  assert.equal(mapDropbazarStatus("delivered"), "DELIVERED");
  assert.equal(mapDropbazarStatus("refunded"), "CANCELLED");
  assert.equal(mapDropbazarStatus("weird", "courier_pending"), "SHIPPED");
  assert.equal(mapDropbazarStatus("weird"), null);
});
