/**
 * Selling price for a DropBazar product (BDT, whole Taka):
 *   suggested price when it is above cost; otherwise cost × (1 + markup%), rounded up.
 * Variants keep the same ratio to their own cost, so a ৳50 dearer variant stays dearer.
 * Never below cost + ৳1 (DropBazar rejects reseller prices under cost).
 */
export function sellingFactor(cost: number, suggested: number | null, markupPercent: number) {
  if (cost > 0 && suggested !== null && suggested > cost) return suggested / cost;
  return 1 + Math.max(0, markupPercent) / 100;
}

export function sellingPrice(cost: number, factor: number) {
  return Math.max(cost + 1, Math.ceil(cost * factor - 1e-9));
}

/** Base price = cheapest variant's selling price; adjustment = each variant's difference. */
export class DropbazarPriceError extends Error {}

/** A variant without its own price (0 / missing) costs the same as the product. */
export const variantCost = (variantPrice: number, productCost: number) => (Number.isFinite(variantPrice) && variantPrice > 0 ? variantPrice : productCost);

export function dropbazarPrices(input: { cost: number; suggestedPrice: number | null; variants: Array<{ id: number; price: number }> }, markupPercent: number) {
  const factor = sellingFactor(input.cost, input.suggestedPrice, markupPercent);
  const costs = [...input.variants.map((variant) => variantCost(variant.price, input.cost)), input.cost].filter((cost) => Number.isFinite(cost) && cost > 0);
  if (!costs.length) throw new DropbazarPriceError("The supplier gave no valid price for this product.");
  // Base = cheapest variant (or the product price when it has no variants).
  const baseCost = input.variants.length ? Math.min(...input.variants.map((variant) => variantCost(variant.price, input.cost)).filter((cost) => cost > 0), Infinity) : input.cost;
  const base = Number.isFinite(baseCost) && baseCost > 0 ? baseCost : Math.min(...costs);
  const basePrice = sellingPrice(base, factor);
  if (!Number.isFinite(basePrice) || basePrice <= 0) throw new DropbazarPriceError("Could not work out a selling price for this product.");
  return {
    baseCost: base,
    basePrice,
    variants: new Map(input.variants.map((variant) => {
      const cost = variantCost(variant.price, input.cost);
      const price = sellingPrice(cost, factor);
      return [variant.id, { cost, price, adjustment: price - basePrice }];
    }))
  };
}
