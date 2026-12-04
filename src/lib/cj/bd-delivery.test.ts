import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyFreightTier, computeBdtPrices, importPreferenceScore, isValidExchangeRate, planDeliveryOptions, usdToBdt } from "@/lib/cj/bd-delivery";
import { defaultDeliveryOption, estimatedArrival, formatArrivalRange, publicCarrierLabel, selectedDeliveryOption } from "@/lib/delivery-options";
import { deliveryOptionViews } from "@/lib/delivery-options-server";

test("USD → BDT rounds up to whole Taka without float drift", () => {
  assert.equal(usdToBdt(10, 122), 1220);
  assert.equal(usdToBdt(0.1 + 0.2, 100), 30);
  assert.equal(usdToBdt(4.1, 122), 501);
  assert.equal(usdToBdt(0, 122), 0);
  assert.throws(() => usdToBdt(-1, 122));
  assert.equal(isValidExchangeRate(121.5), true);
  assert.equal(isValidExchangeRate(5), false);
});

test("freight tiers: courier names → Express, liquid/economy lines → Economy, the rest by days", () => {
  const tier = (logisticName: string, daysMin: number | null, daysMax: number | null) => classifyFreightTier({ logisticName, daysMin, daysMax });
  assert.equal(tier("DHL Official", 5, 7), "EXPRESS");
  assert.equal(tier("FedEx IP", null, null), "EXPRESS");
  assert.equal(tier("UPS Saver", 6, 9), "EXPRESS");
  assert.equal(tier("CJPacket Liquid Line", 20, 45), "ECONOMY");
  assert.equal(tier("Economy Line", 15, 30), "ECONOMY");
  assert.equal(tier("PostNL", 12, 30), "STANDARD");
  assert.equal(tier("CJPacket Postal", 12, 25), "STANDARD");
  assert.equal(tier("Some Line", 6, 9), "EXPRESS");
  assert.equal(tier("Some Line", 25, 60), "ECONOMY");
});

test("delivery options: cheapest per tier, tier default days, Standard is the default", () => {
  const options = planDeliveryOptions([
    { logisticName: "DHL", price: 20, daysMin: 5, daysMax: 7 },
    { logisticName: "FedEx", price: 18, daysMin: null, daysMax: null },
    { logisticName: "PostNL", price: 7, daysMin: 15, daysMax: 30 },
    { logisticName: "Postal", price: 6, daysMin: 12, daysMax: 25 }
  ], 120, { min: 1, max: 3 });
  assert.deepEqual(options.map((o) => [o.tier, o.methodName, o.costBdt, o.deliveryDaysMin, o.deliveryDaysMax, o.isDefault]), [
    ["EXPRESS", "FedEx", 2160, 5, 7, false],
    ["STANDARD", "Postal", 720, 12, 25, true]
  ]);
  const economyOnly = planDeliveryOptions([{ logisticName: "Liquid Line", price: 3, daysMin: 20, daysMax: 60 }], 120, { min: 1, max: 3 });
  assert.equal(economyOnly[0].isDefault, true);
  assert.deepEqual(planDeliveryOptions([], 120, { min: 1, max: 3 }), []);
});

test("BDT prices keep variant differences", () => {
  const prices = computeBdtPrices([{ vid: "a", cost: 20 }, { vid: "b", cost: 21 }], 40, 122);
  assert.equal(prices.basePriceBdt, 3416);
  assert.equal(prices.variants.get("b")?.adjustmentBdt, 171);
});

test("customer view never exposes supplier method names", () => {
  assert.equal(publicCarrierLabel("DHL Official"), "DHL");
  assert.equal(publicCarrierLabel("CJPacket Liquid Line"), null);
  assert.equal(publicCarrierLabel("CJPacket Postal"), null);
  const views = deliveryOptionViews([
    { tier: "ECONOMY", methodName: "CJPacket Liquid Line", costBdt: 501, isDefault: false, deliveryDaysMin: null, deliveryDaysMax: null, processingDaysMin: 1, processingDaysMax: 3 },
    { tier: "EXPRESS", methodName: "DHL Official", costBdt: 2257, isDefault: false, deliveryDaysMin: 5, deliveryDaysMax: 7, processingDaysMin: 1, processingDaysMax: 3 }
  ]);
  assert.deepEqual(views.map((v) => [v.tier, v.carrier, v.feeBdt, v.deliveryDaysMin, v.deliveryDaysMax]), [["EXPRESS", "DHL", 2257, 5, 7], ["ECONOMY", null, 501, 20, 60]]);
  assert.ok(!JSON.stringify(views).includes("CJ"));
  assert.equal(defaultDeliveryOption(views)?.tier, "ECONOMY", "no Standard → cheapest");
  assert.equal(selectedDeliveryOption(views, "EXPRESS")?.feeBdt, 2257);
});

test("arrival window = processing + delivery days", () => {
  const range = estimatedArrival({ processingDaysMin: 1, processingDaysMax: 3, deliveryDaysMin: 5, deliveryDaysMax: 7 }, new Date("2026-12-04T06:00:00Z"));
  assert.equal(range.earliest.toISOString().slice(0, 10), "2026-12-10");
  assert.equal(range.latest.toISOString().slice(0, 10), "2026-12-14");
  assert.equal(formatArrivalRange(range, "en"), "10 Dec – 14 Dec");
});

test("import preference favours video, cheap and fast delivery", () => {
  const slow = importPreferenceScore({ hasVideo: false, options: [{ costUsd: 10, deliveryDaysMax: 40 }] });
  const fastVideo = importPreferenceScore({ hasVideo: true, options: [{ costUsd: 4, deliveryDaysMax: 10 }] });
  assert.ok(fastVideo > slow);
  assert.equal(importPreferenceScore({ hasVideo: true, options: [] }), 0);
});
