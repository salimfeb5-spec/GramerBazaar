import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteShipping, ShippingUnavailableError, type ShippingProduct } from "@/lib/checkout-shipping";

const deps = { findVendor: async () => null, getFallbackRate: async () => null };
const base = { shippingLength: null, shippingWidth: null, shippingHeight: null, shippingWeight: null, lengthUnit: null, widthUnit: null, heightUnit: null, weightUnit: null };
const imported: ShippingProduct = {
  ...base, id: "p1", name: "Phone case", vendorId: "official", shippingIncluded: false,
  shippingOptions: [
    { tier: "EXPRESS", costBdt: 2257, methodName: "DHL Official", isDefault: false },
    { tier: "STANDARD", costBdt: 757, methodName: "CJPacket Postal", isDefault: true }
  ]
};

test("delivery options: chosen tier × quantity, default without a choice, no address needed", async () => {
  const quantities = new Map([["p1", 2]]);
  const chosen = await quoteShipping([imported], quantities, {}, deps, new Map([["p1", "EXPRESS"]]));
  assert.equal(chosen.totalShippingCost, 4514);
  assert.deepEqual(chosen.lineDelivery.get("p1"), { tier: "EXPRESS", methodName: "DHL Official", unitFee: 2257, total: 4514 });
  assert.equal(chosen.vendorShippingCosts.get("official"), 4514);
  assert.deepEqual(chosen.paidShippingProductIds, ["p1"]);
  const fallback = await quoteShipping([imported], quantities, {}, deps);
  assert.equal(fallback.totalShippingCost, 1514, "Standard is the default");
  const unknownTier = await quoteShipping([imported], quantities, {}, deps, new Map([["p1", "ECONOMY"]]));
  assert.equal(unknownTier.lineDelivery.get("p1")?.tier, "STANDARD", "an option the product lacks falls back to the default");
});

test("delivery options: a product whose options are all invalid cannot be ordered", async () => {
  await assert.rejects(quoteShipping([{ ...imported, shippingOptions: [{ tier: "STANDARD", costBdt: Number.NaN, methodName: "x", isDefault: true }] }], new Map([["p1", 1]]), {}, deps), ShippingUnavailableError);
});

test("partner-warehouse (Dhaka) items use the normal courier rates without a vendor address", async () => {
  const item = { id: "d1", name: "Shawl", vendorId: "official", shippingIncluded: false, shippingWeight: 500, weightUnit: "g", shippingLength: null, shippingWidth: null, shippingHeight: null, lengthUnit: null, widthUnit: null, heightUnit: null, shippingOptions: [], dropbazarLink: { id: "l1" } };
  const qty = new Map([["d1", 1]]);
  const dhaka = await quoteShipping([item] as never, qty, { addressLine: "Road 2", city: "Dhaka", state: "Dhaka", country: "BD" }, deps);
  assert.equal(dhaka.totalShippingCost, 70);
  const outside = await quoteShipping([item] as never, new Map([["d1", 3]]), { addressLine: "Station Rd", city: "Rajshahi", state: "Rajshahi", country: "BD" }, deps);
  assert.equal(outside.totalShippingCost, 130 + 20);
  // Without the partner link the same product needs the vendor's address (none here) → unavailable.
  await assert.rejects(quoteShipping([{ ...item, dropbazarLink: null }] as never, qty, { addressLine: "Road 2", city: "Dhaka", state: "Dhaka", country: "BD" }, deps));
});
