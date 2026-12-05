import { test } from "node:test";
import assert from "node:assert/strict";
import { getCjInventory, getCjProductDetail, getCjProductVideos, parseAging, pickFreightOption, type CjCall } from "@/lib/cj/catalog";
import { buildImportPlan, cjOptionAttributes, stockCountries, suggestCategory } from "@/lib/cj/product-mapper";
import { quoteBangladeshFreight } from "@/lib/cj/bd-freight";
import { catalogFixtures, CHINA_ONLY_PID, PHONE_CASE_PID, SPATULA_PID } from "@/lib/cj/testing/fixtures";
import { createMockCj } from "@/lib/cj/testing/mock-cj";
import { cjRequest } from "@/lib/cj/client";

async function connect() {
  const cj = createMockCj({ catalog: catalogFixtures() });
  const tokens = await cjRequest<{ accessToken: string }>("/authentication/getAccessToken", { method: "POST", body: { apiKey: cj.validApiKey }, fetchImpl: cj.fetchImpl, unthrottled: true });
  const call: CjCall = (path, options) => cjRequest(path, { ...options, accessToken: tokens.accessToken, fetchImpl: cj.fetchImpl, unthrottled: true });
  return call;
}

async function load(pid: string) {
  const call = await connect();
  const detail = await getCjProductDetail(call, pid);
  const inventory = await getCjInventory(call, pid);
  const freight = await quoteBangladeshFreight(call, inventory, detail.variants.map((variant) => variant.vid));
  return { call, detail, inventory, freight };
}

const settings = { markupPercent: 40, usdToBdtRate: 122, processingDaysMin: 1, processingDaysMax: 3 };

test("BD plan: ships from the China warehouse, BDT prices, three delivery tiers", async () => {
  const { detail, inventory, freight } = await load(PHONE_CASE_PID);
  assert.equal(freight.sourceCountry, "CN", "the USA warehouse has no route to Bangladesh; China does");
  const plan = buildImportPlan(detail, inventory, freight.options, freight.sourceCountry, settings);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.title, "Shockproof Clear Phone Case");
  assert.deepEqual(plan.variants.map((v) => v.vid), ["V-CASE-BLACK-S", "V-CASE-PINK-L"], "clear has no China stock → skipped");
  // $20 × 1.40 = $28 → ৳3,416; $21 × 1.40 = $29.40 → ৳3,587 (+৳171)
  assert.equal(plan.basePriceUsd, 28);
  assert.equal(plan.basePrice, 3416);
  // Supplier cost kept in USD and converted to Taka (local cost).
  assert.equal(plan.baseCost, 20);
  assert.equal(plan.baseCostBdt, 2440);
  assert.deepEqual(plan.variants.map((v) => [v.cjCost, v.cjCostBdt]), [[20, 2440], [21, 2562]]);
  assert.deepEqual(plan.variants.map((v) => [v.sellingPrice, v.priceAdjustment, v.sellingPriceUsd]), [[3416, 0, 28], [3587, 171, 29.4]]);
  assert.equal(plan.usStockTotal, 5000);
  assert.equal(plan.warehouseCountry, "CN");
  assert.deepEqual(plan.shippingOptions.map((o) => [o.tier, o.methodName, o.costUsd, o.costBdt, o.deliveryDaysMin, o.deliveryDaysMax, o.isDefault]), [
    ["EXPRESS", "DHL Official", 18.5, 2257, 5, 7, false],
    ["STANDARD", "CJPacket Postal", 6.2, 757, 12, 25, true],
    ["ECONOMY", "CJPacket Liquid Line", 4.1, 501, 20, 45, false]
  ]);
  assert.ok(plan.shippingOptions.every((o) => o.processingDaysMin === 1 && o.processingDaysMax === 3));
  assert.equal(plan.images.length, 6, "all product and variant images");
  assert.ok(plan.images.every((url) => url.startsWith("https://cf.cjdropshipping.com/")), "CJ URLs are only download sources");
});

test("BD plan filters: no Bangladesh route, no stock, no images, no price", async () => {
  const spatula = await load(SPATULA_PID);
  assert.equal(spatula.freight.options.length, 0, "US-only stock has no route to Bangladesh");
  const rejected = buildImportPlan(spatula.detail, spatula.inventory, spatula.freight.options, spatula.freight.sourceCountry, settings);
  assert.deepEqual(rejected, { ok: false, reason: "CJ has no delivery method to Bangladesh for this product." });

  const phone = await load(PHONE_CASE_PID);
  assert.equal(buildImportPlan(phone.detail, phone.inventory, phone.freight.options, null, settings).ok, false);
  assert.deepEqual(buildImportPlan({ ...phone.detail, images: [], variants: phone.detail.variants.map((v) => ({ ...v, image: null })) }, phone.inventory, phone.freight.options, "CN", settings), { ok: false, reason: "CJ product has no images." });
  const unpriced = buildImportPlan({ ...phone.detail, variants: phone.detail.variants.map((v) => ({ ...v, price: 0 })) }, phone.inventory, phone.freight.options, "CN", settings);
  assert.equal(unpriced.ok, false);

  const china = await load(CHINA_ONLY_PID);
  assert.equal(buildImportPlan(china.detail, china.inventory, china.freight.options, china.freight.sourceCountry, settings).ok, true, "China-only products are now importable");
});

test("CJ videos: listed videos only, in CJ order", async () => {
  const call = await connect();
  const videos = await getCjProductVideos(call, PHONE_CASE_PID);
  assert.deepEqual(videos.map((video) => video.url), ["https://download-only-api.cjdropshipping.com/abc/case.mp4", "https://download-only-api.cjdropshipping.com/abc/case-2.mp4"]);
  assert.deepEqual(await getCjProductVideos(call, SPATULA_PID), []);
});

test("CJ plan: option names, freight choice, warehouses, delivery days and category suggestion", async () => {
  assert.deepEqual(cjOptionAttributes([{ key: "Red", name: "" }, { key: "Blue", name: "" }], []), [{ Color: "Red" }, { Color: "Blue" }]);
  assert.deepEqual(cjOptionAttributes([{ key: "S", name: "" }, { key: "XL", name: "" }], []), [{ Size: "S" }, { Size: "XL" }]);
  assert.deepEqual(cjOptionAttributes([{ key: "A-1", name: "" }, { key: "B", name: "" }], []), [{ Option: "A-1" }, { Option: "B" }]);
  assert.deepEqual(parseAging("2-5"), { daysMin: 2, daysMax: 5 });
  assert.deepEqual(parseAging(""), { daysMin: null, daysMax: null });
  assert.equal(pickFreightOption([{ logisticName: "slow", price: 1, daysMin: 8, daysMax: 15 }, { logisticName: "fast-expensive", price: 9, daysMin: 1, daysMax: 3 }, { logisticName: "fast-cheap", price: 6, daysMin: 2, daysMax: 3 }])?.logisticName, "fast-cheap");
  const { inventory, detail } = await load(PHONE_CASE_PID);
  assert.deepEqual(stockCountries(inventory, detail.variants.map((v) => v.vid)), [{ country: "CN", stock: 5000 }, { country: "US", stock: 37 }]);
  const categories = [{ id: "home", name: "Home & Kitchen" }, { id: "phone", name: "Phone Accessories" }, { id: "fashion", name: "Fashion" }];
  assert.equal(suggestCategory("Electronics, Phone Accessories / Phone Cases", categories), "phone");
  assert.equal(suggestCategory("Home & Garden, Kitchen / Kitchen Tools", categories), "home");
  assert.equal(suggestCategory("Pet Supplies", categories), null);
});
