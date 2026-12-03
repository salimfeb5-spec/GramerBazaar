import assert from "node:assert/strict";
import test from "node:test";
import { shipmentRegistrationSchema } from "@/lib/shipment-registration";

test("other carriers require a courier name and accept shipping notes", () => {
  assert.equal(shipmentRegistrationSchema.safeParse({ carrier: "OTHER", trackingNumber: "12345", courierName: "  " }).success, false);
  const result = shipmentRegistrationSchema.parse({ carrier: "OTHER", trackingNumber: " 12345 ", courierName: " Local Courier ", shippingNotes: " Leave with reception " });
  assert.equal(result.courierName, "Local Courier");
  assert.equal(result.shippingNotes, "Leave with reception");
  assert.equal(result.trackingNumber, "12345");
});

test("supported carriers need no custom name and reject invalid tracking data", () => {
  assert.equal(shipmentRegistrationSchema.safeParse({ carrier: "UPS", trackingNumber: "12345" }).success, true);
  assert.equal(shipmentRegistrationSchema.safeParse({ carrier: "UPS", trackingNumber: "1" }).success, false);
  assert.equal(shipmentRegistrationSchema.safeParse({ carrier: "OTHER", trackingNumber: "12345", courierName: "Courier", shippingNotes: "x".repeat(1001) }).success, false);
});
