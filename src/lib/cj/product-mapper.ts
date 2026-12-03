/**
 * Pure mapping from CJ data to a GramerBazaar product plan (no I/O; unit-tested).
 * Phase 1 rules: USA-warehouse stock only; price = (CJ cost + estimated CJ shipping) × (1 + markup);
 * shipping included ("Free Shipping"); every customer-facing field cleaned of CJ references.
 */
import type { CjFreightOption, CjInventory, CjProductDetail, CjVariantDetail } from "@/lib/cj/catalog";
import { cjSellingPrice } from "@/lib/cj/pricing";
import { cleanCjDescription, cleanCjTitle } from "@/lib/cj/sanitize";

export const MAX_IMPORT_VARIANTS = 50;
export const MAX_IMPORT_IMAGES = 8;

export type PlannedVariant = {
  vid: string;
  cjSku: string | null;
  key: string;
  attributes: Record<string, string>;
  cjCost: number;
  usStock: number;
  sellingPrice: number;
  priceAdjustment: number;
  weightGrams: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
};

export type ImportPlan = {
  ok: true;
  title: string;
  descriptionHtml: string;
  images: string[];
  variants: PlannedVariant[];
  /** Single CJ variant → no ProductVariant rows; the product itself carries stock and price. */
  singleVariant: boolean;
  baseCost: number;
  shippingCost: number;
  markupPercent: number;
  basePrice: number;
  usStockTotal: number;
  logisticName: string;
  deliveryDaysMin: number | null;
  deliveryDaysMax: number | null;
  productWeightGrams: number | null;
  packingWeightGrams: number | null;
  shippingWeightGrams: number | null;
  dimensionsCm: { length: number; width: number; height: number } | null;
  warehouseCountry: string;
  warehouses: CjInventory["warehouses"];
  skippedVariants: number;
};

export type ImportPlanResult = ImportPlan | { ok: false; reason: string };

const SIZE_VALUE = /^(?:XXS|XS|S|M|L|XL|XXL|XXXL|[2-6]XL|\d{1,3}(?:\.\d)?\s*(?:cm|mm|in|inch|"|ml|l|oz|g|kg)?|one size|free size)$/i;
const COLOR_VALUE = /\b(?:black|white|red|blue|green|yellow|pink|purple|orange|grey|gray|brown|beige|gold|silver|navy|khaki|rose|apricot|coffee|wine|transparent|clear|multicolou?r)\b/i;

/** Names CJ variant key parts ("Black-XXL") as product options, without inventing CJ wording. */
export function cjOptionAttributes(variants: Pick<CjVariantDetail, "key" | "name">[], keyNames: string[]) {
  const parts = variants.map((variant) => (variant.key || "").split("-").map((part) => part.trim()).filter(Boolean));
  const width = parts[0]?.length ?? 0;
  const consistent = width > 0 && width <= 5 && parts.every((row) => row.length === width);
  if (!consistent) return variants.map((variant, index) => ({ Option: (variant.key || `Option ${index + 1}`).slice(0, 80) }));
  const names = Array.from({ length: width }, (_, position) => {
    const given = keyNames.length === width ? cleanCjTitle(keyNames[position]) : "";
    if (given && given.length <= 40) return given;
    const column = parts.map((row) => row[position]);
    if (column.every((value) => SIZE_VALUE.test(value))) return "Size";
    if (column.some((value) => COLOR_VALUE.test(value))) return "Color";
    return width === 1 ? "Style" : `Option ${position + 1}`;
  });
  // Option names must be unique (case-insensitive).
  const seen = new Map<string, number>();
  const uniqueNames = names.map((name) => {
    const count = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), count);
    return count === 1 ? name : `${name} ${count}`;
  });
  return parts.map((row) => Object.fromEntries(row.map((value, position) => [uniqueNames[position], value.slice(0, 80)])));
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export function buildImportPlan(
  detail: CjProductDetail,
  inventory: CjInventory,
  freight: CjFreightOption | null,
  options: { markupPercent: number; allowNonUsWarehouses?: boolean }
): ImportPlanResult {
  const title = cleanCjTitle(detail.name);
  if (title.length < 3) return { ok: false, reason: "CJ product has no usable English title." };
  if (!detail.variants.length) return { ok: false, reason: "CJ product has no variants." };

  const withStock = detail.variants.map((variant) => {
    const counts = inventory.byVariant.get(variant.vid) ?? {};
    const usStock = counts.US ?? 0;
    const anyStock = Object.values(counts).reduce((sum, value) => sum + value, 0);
    return { variant, usStock: Math.min(usStock, 100_000), anyStock };
  });
  const eligible = withStock.filter((row) => (options.allowNonUsWarehouses ? row.anyStock : row.usStock) > 0);
  if (!eligible.length) return { ok: false, reason: "No stock in a USA warehouse (USA warehouses only)." };
  if (!freight) return { ok: false, reason: "CJ has no shipping method from its USA warehouse to the USA for this product." };

  // Keep up to 50 variants with the most US stock, in CJ's original order.
  const kept = [...eligible].sort((a, b) => b.usStock - a.usStock).slice(0, MAX_IMPORT_VARIANTS);
  const keptSet = new Set(kept.map((row) => row.variant.vid));
  const ordered = eligible.filter((row) => keptSet.has(row.variant.vid));

  const attributes = cjOptionAttributes(ordered.map((row) => row.variant), detail.variantKeyNames);
  const seenCombos = new Set<string>();
  const shippingCost = round2(freight.price);
  const baseCost = round2(Math.min(...ordered.map((row) => row.variant.price)));
  if (!(baseCost > 0)) return { ok: false, reason: "CJ returned no product cost." };
  const basePrice = cjSellingPrice(baseCost, shippingCost, options.markupPercent);

  const variants: PlannedVariant[] = [];
  ordered.forEach((row, index) => {
    const combo = JSON.stringify(Object.entries(attributes[index]).map(([k, v]) => [k.toLowerCase(), v.toLowerCase()]).sort());
    if (seenCombos.has(combo)) return;
    seenCombos.add(combo);
    const cost = round2(row.variant.price);
    const sellingPrice = cjSellingPrice(cost, shippingCost, options.markupPercent);
    variants.push({
      vid: row.variant.vid,
      cjSku: row.variant.sku || null,
      key: row.variant.key,
      attributes: attributes[index],
      cjCost: cost,
      usStock: row.usStock,
      sellingPrice,
      priceAdjustment: round2(sellingPrice - basePrice),
      weightGrams: row.variant.weightGrams,
      lengthMm: row.variant.lengthMm,
      widthMm: row.variant.widthMm,
      heightMm: row.variant.heightMm
    });
  });

  const first = variants[0];
  const dims = first?.lengthMm && first.widthMm && first.heightMm
    ? { length: round2(first.lengthMm / 10), width: round2(first.widthMm / 10), height: round2(first.heightMm / 10) }
    : null;
  const shippingWeightGrams = detail.packingWeightGrams ?? detail.productWeightGrams ?? Math.max(0, ...variants.map((variant) => variant.weightGrams ?? 0)) ?? null;
  const images = [...new Set([...detail.images, ...ordered.map((row) => row.variant.image).filter((url): url is string => Boolean(url))])].slice(0, MAX_IMPORT_IMAGES);
  if (!images.length) return { ok: false, reason: "CJ product has no images." };

  return {
    ok: true,
    title,
    descriptionHtml: cleanCjDescription(detail.description, title),
    images,
    variants,
    singleVariant: variants.length === 1,
    baseCost,
    shippingCost,
    markupPercent: options.markupPercent,
    basePrice,
    usStockTotal: variants.reduce((sum, variant) => sum + variant.usStock, 0),
    logisticName: freight.logisticName,
    deliveryDaysMin: freight.daysMin,
    deliveryDaysMax: freight.daysMax,
    productWeightGrams: detail.productWeightGrams,
    packingWeightGrams: detail.packingWeightGrams,
    shippingWeightGrams: shippingWeightGrams && shippingWeightGrams > 0 ? shippingWeightGrams : null,
    dimensionsCm: dims,
    warehouseCountry: options.allowNonUsWarehouses ? (inventory.warehouses.find((w) => w.total > 0)?.countryCode ?? "US") : "US",
    warehouses: inventory.warehouses,
    skippedVariants: detail.variants.length - variants.length
  };
}

/** Best local category for a CJ category name (token overlap); null when nothing matches. */
export function suggestCategory(cjCategoryName: string | null, categories: Array<{ id: string; name: string }>) {
  if (!cjCategoryName) return null;
  const tokens = (value: string) => new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 2 && !["and", "the", "for", "with"].includes(token)));
  const wanted = tokens(cjCategoryName);
  let best: { id: string; score: number } | null = null;
  for (const category of categories) {
    const score = [...tokens(category.name)].filter((token) => wanted.has(token) || wanted.has(token.replace(/s$/, "")) || wanted.has(`${token}s`)).length;
    if (score > 0 && (!best || score > best.score)) best = { id: category.id, score };
  }
  return best?.id ?? null;
}
