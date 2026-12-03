import { z } from "zod";

const attributesSchema = z.record(
  z.string().trim().min(1).max(40),
  z.string().trim().min(1).max(80)
).refine((attributes) => Object.keys(attributes).length >= 1 && Object.keys(attributes).length <= 5, "Variants need between one and five option types.");

const variantSchema = z.union([
  z.object({
    attributes: attributesSchema,
    stock: z.number().int().min(0).max(100000),
    sku: z.string().trim().max(80).optional(),
    priceAdjustment: z.number().min(-100000).max(100000).optional()
  }),
  z.object({
    size: z.string().trim().min(1).max(40),
    color: z.string().trim().min(1).max(80),
    stock: z.number().int().min(0).max(100000),
    sku: z.string().trim().max(80).optional(),
    priceAdjustment: z.number().min(-100000).max(100000).optional()
  }).transform(({ size, color, stock, sku, priceAdjustment }) => ({
    attributes: { Size: size, Color: color },
    stock,
    ...(sku !== undefined ? { sku } : {}),
    ...(priceAdjustment !== undefined ? { priceAdjustment } : {})
  }))
]);

export const productVariantsSchema = z.array(variantSchema).max(50).superRefine((variants, context) => {
  const combinations = new Set<string>();
  const skus = new Set<string>();
  const expectedAttributes = variants[0] ? Object.keys(variants[0].attributes).sort().join("\u0000") : "";
  variants.forEach((variant, index) => {
    const attributeNames = Object.keys(variant.attributes).map((name) => name.toLocaleLowerCase());
    if (new Set(attributeNames).size !== attributeNames.length) {
      context.addIssue({ code: "custom", path: [index, "attributes"], message: "Product option names must be unique regardless of capitalization." });
    }
    const attributes = Object.keys(variant.attributes).sort().join("\u0000");
    if (attributes !== expectedAttributes) {
      context.addIssue({ code: "custom", path: [index, "attributes"], message: "Every variant must use the same product option names." });
    }
    if (variant.priceAdjustment !== undefined && Math.round(variant.priceAdjustment * 100) !== variant.priceAdjustment * 100) {
      context.addIssue({ code: "custom", path: [index, "priceAdjustment"], message: "Variant price adjustments must be in whole cents." });
    }
    const combination = Object.entries(variant.attributes)
      .map(([name, value]) => `${name.trim().toLocaleLowerCase()}\u0000${value.trim().toLocaleLowerCase()}`)
      .sort()
      .join("\u0001");
    if (combinations.has(combination)) {
      context.addIssue({ code: "custom", path: [index], message: "Product variant combinations must be unique." });
    }
    combinations.add(combination);
    if (variant.sku) {
      const sku = variant.sku.toLocaleLowerCase();
      if (skus.has(sku)) context.addIssue({ code: "custom", path: [index, "sku"], message: "Variant SKUs must be unique." });
      skus.add(sku);
    }
  });
});

export type ProductVariantInput = z.infer<typeof productVariantsSchema>[number];

export function variantAttributes(variant: { attributes?: unknown; size?: string | null; color?: string | null }) {
  if (typeof variant.attributes === "object" && variant.attributes !== null && !Array.isArray(variant.attributes)) {
    const entries = Object.entries(variant.attributes).filter((entry): entry is [string, string] =>
      typeof entry[0] === "string" && typeof entry[1] === "string" && Boolean(entry[0].trim()) && Boolean(entry[1].trim())
    );
    if (entries.length) return Object.fromEntries(entries);
  }
  return {
    ...(variant.size?.trim() ? { Size: variant.size.trim() } : {}),
    ...(variant.color?.trim() ? { Color: variant.color.trim() } : {})
  };
}

export function variantLabel(attributes: Record<string, string>) {
  return Object.entries(attributes).map(([name, value]) => `${name}: ${value}`).join(" · ");
}

export function variantUnitPrice(basePrice: number, priceAdjustment?: number | null) {
  return basePrice + (priceAdjustment ?? 0);
}

export function hasValidVariantPricing(
  variants: Array<{ priceAdjustment?: number }>,
  listingPrice: number,
  vendorPrice = listingPrice
) {
  const listingCents = Math.round(listingPrice * 100);
  const vendorCents = Math.round(vendorPrice * 100);
  return variants.every(({ priceAdjustment = 0 }) => {
    const adjustmentCents = Math.round(priceAdjustment * 100);
    return listingCents + adjustmentCents > 0 && vendorCents + adjustmentCents >= 0;
  });
}
