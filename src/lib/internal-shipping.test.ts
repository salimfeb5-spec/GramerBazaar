import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateInternalShippingRate, shippingZone } from "./internal-shipping";
import { formatCurrency } from "./currency";
import { MARKET_COUNTRY, MARKET_CURRENCY } from "./market";

test("market defaults to Bangladesh and Taka", () => {
  assert.equal(MARKET_COUNTRY, "BD");
  assert.equal(MARKET_CURRENCY, "BDT");
  assert.match(formatCurrency(1250), /৳/);
});

test("Dhaka destinations and same-city parcels use the inside-Dhaka rate", () => {
  assert.equal(shippingZone({ city: "Rajshahi" }, { city: "Dhaka" }), "INSIDE_DHAKA");
  assert.equal(shippingZone({ city: "Sylhet" }, { city: "Mirpur", district: "Dhaka" }), "INSIDE_DHAKA");
  assert.equal(shippingZone({ city: "Khulna" }, { city: "khulna " }), "INSIDE_DHAKA");
  assert.equal(shippingZone({ city: "Dhaka" }, { city: "Cumilla" }), "OUTSIDE_DHAKA");
});

test("first kilogram uses the zone rate and each extra started kilogram adds the per-kg charge", () => {
  assert.equal(calculateInternalShippingRate({ weightKg: 0.5, origin: { city: "Dhaka" }, destination: { city: "Dhaka" } }).total, 70);
  assert.equal(calculateInternalShippingRate({ weightKg: 1, origin: { city: "Dhaka" }, destination: { city: "Bogura" } }).total, 130);
  assert.equal(calculateInternalShippingRate({ weightKg: 2.2, origin: { city: "Dhaka" }, destination: { city: "Bogura" } }).total, 130 + 2 * 20);
  assert.throws(() => calculateInternalShippingRate({ weightKg: 0, origin: {}, destination: {} }));
});
