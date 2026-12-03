import assert from "node:assert/strict";
import { test } from "node:test";
import { billingAddressSchema } from "./billing-address";

test("billing address validates required fields and normalizes country", () => {
  const parsed = billingAddressSchema.parse({ name: "Customer", addressLine: "123 Main Street", city: "Toronto", country: "ca", postalCode: "M5V 2T6" });
  assert.equal(parsed.country, "CA");
  assert.equal(parsed.postalCode, "M5V 2T6");
  assert.equal(billingAddressSchema.safeParse({ name: "", country: "US" }).success, false);
});
