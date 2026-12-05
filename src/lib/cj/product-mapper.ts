/**
 * Pure mapping from CJ data to a GramerBazaar product plan (no I/O; unit-tested).
 * Bangladesh rules:
 *   - stock from one source warehouse (the one with a delivery method to Bangladesh)
 *   - price USD = CJ cost × (1 + markup); shown to customers in BDT (ceil(USD × rate))
 *   - delivery is charged separately per chosen option (Express / Standard / Economy), stored in USD and BDT
 *   - only products with an image, a delivery method to Bangladesh and a valid price are importable
 *   - every customer-facing field cleaned of CJ references
 */
import type { CjFreightOption, CjInventory, CjProductDetail, CjVariantDetail } from "@/lib/cj/catalog";
import { computeBdtPrices, planDeliveryOptions, type PlannedShippingOption } from "@/lib/cj/bd-delivery";
import { cleanCjDescription, cleanCjTitle } from "@/lib/cj/sanitize";

export const MAX_IMPORT_VARIANTS = 50;
// "All product images": CJ products rarely have more; the cap protects storage.
export const MAX_IMPORT_IMAGES = 20;

export type PlannedVariant = {
  vid: string;
  cjSku: string | null;
  key: string;
  attributes: Record<string, string>;
  /** Supplier cost: USD and Taka */
  cjCost: number;
  cjCostBdt: number;
  /** Stock at the source warehouse (field name kept from the USA-only phase). */
  usStock: number;
  /** BDT */
  sellingPrice: number;
  sellingPriceUsd: number;
  /** BDT difference from the base price */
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
  /** Supplier cost (USD) of the cheapest variant */
  baseCost: number;
  /** Local cost: the supplier cost in Taka */
  baseCostBdt: number;
  /** USD cost of the default delivery option */
  shippingCost: number;
  markupPercent: number;
  /** BDT (customer price) */
  basePrice: number;
  basePriceUsd: number;
  exchangeRate: number;
  /** One option per delivery tier to Bangladesh (USD and BDT). */
  shippingOptions: PlannedShippingOption[];
  /** Source-warehouse stock total (field name kept from the USA-only phase). */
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

export type ImportPlanOptions = { markupPercent: number; usdToBdtRate: number; processingDaysMin?: number; processingDaysMax?: number };

/** Warehouse countries with stock for any of the variants, most stock first (China first on ties). */
export function stockCountries(inventory: CjInventory, variantIds: string[]) {
  const totals = new Map<string, number>();
  for (const vid of variantIds) for (const [country, stock] of Object.entries(inventory.byVariant.get(vid) ?? {})) if (stock > 0) totals.set(country, (totals.get(country) ?? 0) + stock);
  return [...totals.entries()].sort((a, b) => b[1] - a[1] || Number(b[0] === "CN") - Number(a[0] === "CN")).map(([country, stock]) => ({ country, stock }));
}

/**
 * @param freightOptions CJ freight quote from `sourceCountry` to Bangladesh (all methods).
 * @param sourceCountry  warehouse the product ships from, or null when no warehouse has stock.
 */
export function buildImportPlan(
  detail: CjProductDetail,
  inventory: CjInventory,
  freightOptions: CjFreightOption[],
  sourceCountry: string | null,
  options: ImportPlanOptions
): ImportPlanResult {
  const title = cleanCjTitle(detail.name);
  if (title.length < 3) return { ok: false, reason: "CJ product has no usable English title." };
  if (!detail.variants.length) return { ok: false, reason: "CJ product has no variants." };

  const images = [...new Set([...detail.images, ...detail.variants.map((variant) => variant.image).filter((url): url is string => Boolean(url))])].slice(0, MAX_IMPORT_IMAGES);
  if (!images.length) return { ok: false, reason: "CJ product has no images." };
  if (!sourceCountry) return { ok: false, reason: "No warehouse has stock for this product." };

  const withStock = detail.variants.map((variant) => ({ variant, usStock: Math.min(inventory.byVariant.get(variant.vid)?.[sourceCountry] ?? 0, 100_000) }));
  const eligible = withStock.filter((row) => row.usStock > 0 && row.variant.price > 0);
  if (!eligible.length) return { ok: false, reason: `No priced variant has stock in the ${sourceCountry} warehouse.` };

  const shippingOptions = planDeliveryOptions(freightOptions, options.usdToBdtRate, { min: options.processingDaysMin ?? 1, max: options.processingDaysMax ?? 3 });
  if (!shippingOptions.length) return { ok: false, reason: "CJ has no delivery method to Bangladesh for this product." };
  const defaultOption = shippingOptions.find((option) => option.isDefault) ?? shippingOptions[0];

  // Keep up to 50 variants with the most stock, in CJ's original order.
  const kept = new Set([...eligible].sort((a, b) => b.usStock - a.usStock).slice(0, MAX_IMPORT_VARIANTS).map((row) => row.variant.vid));
  const ordered = eligible.filter((row) => kept.has(row.variant.vid));

  const attributes = cjOptionAttributes(ordered.map((row) => row.variant), detail.variantKeyNames);
  const prices = computeBdtPrices(ordered.map((row) => ({ vid: row.variant.vid, cost: round2(row.variant.price) })), options.markupPercent, options.usdToBdtRate);
  if (!(prices.baseCost > 0) || !(prices.basePriceBdt > 0)) return { ok: false, reason: "CJ returned no valid product price." };

  const seenCombos = new Set<string>();
  const variants: PlannedVariant[] = [];
  ordered.forEach((row, index) => {
    const combo = JSON.stringify(Object.entries(attributes[index]).map(([k, v]) => [k.toLowerCase(), v.toLowerCase()]).sort());
    if (seenCombos.has(combo)) return;
    seenCombos.add(combo);
    const price = prices.variants.get(row.variant.vid)!;
    variants.push({
      vid: row.variant.vid,
      cjSku: row.variant.sku || null,
      key: row.variant.key,
      attributes: attributes[index],
      cjCost: round2(row.variant.price),
      cjCostBdt: price.costBdt,
      usStock: row.usStock,
      sellingPrice: price.priceBdt,
      sellingPriceUsd: price.priceUsd,
      priceAdjustment: price.adjustmentBdt,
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
  const shippingWeightGrams = detail.packingWeightGrams ?? detail.productWeightGrams ?? Math.max(0, ...variants.map((variant) => variant.weightGrams ?? 0));

  return {
    ok: true,
    title,
    descriptionHtml: cleanCjDescription(detail.description, title),
    images,
    variants,
    singleVariant: variants.length === 1,
    baseCost: prices.baseCost,
    baseCostBdt: prices.baseCostBdt,
    shippingCost: defaultOption.costUsd,
    markupPercent: options.markupPercent,
    basePrice: prices.basePriceBdt,
    basePriceUsd: prices.basePriceUsd,
    exchangeRate: options.usdToBdtRate,
    shippingOptions,
    usStockTotal: variants.reduce((sum, variant) => sum + variant.usStock, 0),
    logisticName: defaultOption.methodName,
    deliveryDaysMin: defaultOption.deliveryDaysMin,
    deliveryDaysMax: defaultOption.deliveryDaysMax,
    productWeightGrams: detail.productWeightGrams,
    packingWeightGrams: detail.packingWeightGrams,
    shippingWeightGrams: shippingWeightGrams && shippingWeightGrams > 0 ? shippingWeightGrams : null,
    dimensionsCm: dims,
    warehouseCountry: sourceCountry,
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
