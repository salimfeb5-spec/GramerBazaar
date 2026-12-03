import assert from "node:assert/strict";
import test from "node:test";
import { hasValidVariantPricing, productVariantsSchema, variantAttributes, variantLabel, variantUnitPrice } from "@/lib/product-variants";

test("legacy size and color options normalize to named attributes", () => {
  assert.deepEqual(variantAttributes({ size: "M", color: "Blue", attributes: {} }), { Size: "M", Color: "Blue" });
});

test("custom variant attributes validate unique combinations and support price adjustments", () => {
  const parsed = productVariantsSchema.safeParse([
    { attributes: { Model: "Phone X", Color: "Blue" }, stock: 3, sku: "BLUE-X", priceAdjustment: 5 }
  ]);
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(variantLabel(parsed.data[0].attributes), "Model: Phone X · Color: Blue");
    assert.equal(variantUnitPrice(20, parsed.data[0].priceAdjustment), 25);
  }
});

test("clothing and shoe size/color options remain valid", () => {
  for (const size of ["M", "9"]) {
    const parsed = productVariantsSchema.safeParse([
      { attributes: { Size: size, Color: "Black" }, stock: 3, priceAdjustment: 2.5 }
    ]);
    assert.equal(parsed.success, true);
  }
});

test("duplicate variant combinations are rejected regardless of attribute order", () => {
  const parsed = productVariantsSchema.safeParse([
    { attributes: { Color: "Black", Model: "Phone X" }, stock: 1 },
    { attributes: { Model: "Phone X", Color: "black" }, stock: 1 }
  ]);
  assert.equal(parsed.success, false);
});

test("variant axes and price adjustments must be consistent and safely priced", () => {
  assert.equal(productVariantsSchema.safeParse([
    { attributes: { Size: "S" }, stock: 1 },
    { attributes: { Color: "Blue" }, stock: 1 }
  ]).success, false);
  assert.equal(productVariantsSchema.safeParse([
    { attributes: { Size: "S" }, stock: 1, priceAdjustment: 0.001 }
  ]).success, false);
  assert.equal(hasValidVariantPricing([{ priceAdjustment: -10 }], 10), false);
  assert.equal(hasValidVariantPricing([{ priceAdjustment: -9.99 }], 10), true);
  assert.equal(productVariantsSchema.safeParse([
    { attributes: { Size: "S" }, stock: 1 },
    { attributes: { size: "M" }, stock: 1 }
  ]).success, false);
});
