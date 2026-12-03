import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAging, pickFreightOption } from "@/lib/cj/catalog";
import { buildImportPlan, cjOptionAttributes, suggestCategory } from "@/lib/cj/product-mapper";
import { getCjInventory, getCjProductDetail, type CjCall } from "@/lib/cj/catalog";
import { catalogFixtures, CHINA_ONLY_PID, PHONE_CASE_PID } from "@/lib/cj/testing/fixtures";
import { createMockCj } from "@/lib/cj/testing/mock-cj";
import { cjRequest } from "@/lib/cj/client";

async function load(pid: string) {
  const cj = createMockCj({ catalog: catalogFixtures() });
  const tokens = await cjRequest<{ accessToken: string }>("/authentication/getAccessToken", { method: "POST", body: { apiKey: cj.validApiKey }, fetchImpl: cj.fetchImpl, unthrottled: true });
  const call: CjCall = (path, options) => cjRequest(path, { ...options, accessToken: tokens.accessToken, fetchImpl: cj.fetchImpl, unthrottled: true });
  return { detail: await getCjProductDetail(call, pid), inventory: await getCjInventory(call, pid) };
}

const usps = { logisticName: "USPS+", price: 5, daysMin: 2, daysMax: 5 };

test("CJ plan: USA-only variants, $20 + $5 shipping × 1.40 = $35 base price, variant adjustments", async () => {
  const { detail, inventory } = await load(PHONE_CASE_PID);
  const plan = buildImportPlan(detail, inventory, usps, { markupPercent: 40 });
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.title, "Shockproof Clear Phone Case");
  assert.deepEqual(plan.variants.map((v) => v.vid), ["V-CASE-BLACK-S", "V-CASE-CLEAR-M"], "pink has no US stock → skipped");
  assert.equal(plan.skippedVariants, 1);
  assert.equal(plan.basePrice, 35);
  assert.deepEqual(plan.variants.map((v) => [v.sellingPrice, v.priceAdjustment]), [[35, 0], [38.5, 3.5]]);
  assert.equal(plan.usStockTotal, 37);
  assert.deepEqual(plan.variants[0].attributes, { Color: "Black", Size: "S" });
  assert.deepEqual(plan.dimensionsCm, { length: 16, width: 8, height: 1.2 });
  assert.equal(plan.shippingWeightGrams, 60);
  assert.equal(plan.warehouseCountry, "US");
  assert.ok(plan.images.every((url) => url.startsWith("https://cf.cjdropshipping.com/")), "CJ URLs are only download sources");
});

test("CJ plan: China-only product is rejected (USA warehouses only); missing freight is rejected", async () => {
  const china = await load(CHINA_ONLY_PID);
  const rejected = buildImportPlan(china.detail, china.inventory, usps, { markupPercent: 40 });
  assert.deepEqual(rejected, { ok: false, reason: "No stock in a USA warehouse (USA warehouses only)." });
  const phone = await load(PHONE_CASE_PID);
  assert.equal(buildImportPlan(phone.detail, phone.inventory, null, { markupPercent: 40 }).ok, false);
});

test("CJ plan: option names, freight choice, delivery days and category suggestion", () => {
  assert.deepEqual(cjOptionAttributes([{ key: "Red", name: "" }, { key: "Blue", name: "" }], []), [{ Color: "Red" }, { Color: "Blue" }]);
  assert.deepEqual(cjOptionAttributes([{ key: "S", name: "" }, { key: "XL", name: "" }], []), [{ Size: "S" }, { Size: "XL" }]);
  assert.deepEqual(cjOptionAttributes([{ key: "A-1", name: "" }, { key: "B", name: "" }], []), [{ Option: "A-1" }, { Option: "B" }]);
  assert.deepEqual(parseAging("2-5"), { daysMin: 2, daysMax: 5 });
  assert.deepEqual(parseAging(""), { daysMin: null, daysMax: null });
  assert.equal(pickFreightOption([{ logisticName: "slow", price: 1, daysMin: 8, daysMax: 15 }, { logisticName: "fast-expensive", price: 9, daysMin: 1, daysMax: 3 }, { logisticName: "fast-cheap", price: 6, daysMin: 2, daysMax: 3 }])?.logisticName, "fast-cheap");
  const categories = [{ id: "home", name: "Home & Kitchen" }, { id: "phone", name: "Phone Accessories" }, { id: "fashion", name: "Fashion" }];
  assert.equal(suggestCategory("Electronics, Phone Accessories / Phone Cases", categories), "phone");
  assert.equal(suggestCategory("Home & Garden, Kitchen / Kitchen Tools", categories), "home");
  assert.equal(suggestCategory("Pet Supplies", categories), null);
});
