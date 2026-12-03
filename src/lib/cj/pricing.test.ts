import { test } from "node:test";
import assert from "node:assert/strict";
import { cjPriceBreakdown, cjSellingPrice, CJ_MARKUP_PRESETS, DEFAULT_CJ_MARKUP_PERCENT, isValidMarkupPercent } from "@/lib/cj/pricing";

test("CJ pricing: agreed example ($20 + $5) × 1.40 = $35.00", () => {
  assert.equal(DEFAULT_CJ_MARKUP_PERCENT, 40);
  assert.equal(cjSellingPrice(20, 5, 40), 35);
  assert.deepEqual(cjPriceBreakdown(20, 5, 40), { productCost: 20, shippingCost: 5, totalCost: 25, markupPercent: 40, markupAmount: 10, sellingPrice: 35 });
});

test("CJ pricing: every admin preset and a custom value, rounded to the cent", () => {
  assert.deepEqual([...CJ_MARKUP_PRESETS], [10, 15, 20, 30, 40, 50]);
  assert.deepEqual(CJ_MARKUP_PRESETS.map((m) => cjSellingPrice(20, 5, m)), [27.5, 28.75, 30, 32.5, 35, 37.5]);
  assert.equal(cjSellingPrice(12.99, 4.37, 37.5), 23.87); // 17.36 × 1.375 = 23.87
  assert.equal(cjSellingPrice(0.1, 0.2, 0), 0.3); // no floating-point drift
  assert.equal(cjSellingPrice(19.99, 0, 33.33), 26.65);
});

test("CJ pricing: rejects invalid inputs", () => {
  assert.throws(() => cjSellingPrice(-1, 5, 40));
  assert.throws(() => cjSellingPrice(20, Number.NaN, 40));
  assert.throws(() => cjSellingPrice(20, 5, 501));
  assert.throws(() => cjSellingPrice(20, 5, 12.345));
  assert.equal(isValidMarkupPercent(12.34), true);
  assert.equal(isValidMarkupPercent(-1), false);
});
