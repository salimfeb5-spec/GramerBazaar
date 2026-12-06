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
export function dropbazarPrices(input: { cost: number; suggestedPrice: number | null; variants: Array<{ id: number; price: number }> }, markupPercent: number) {
  const factor = sellingFactor(input.cost, input.suggestedPrice, markupPercent);
  const costs = input.variants.length ? input.variants.map((variant) => variant.price) : [input.cost];
  const baseCost = Math.min(...costs.filter((cost) => cost > 0));
  const basePrice = sellingPrice(baseCost, factor);
  return {
    baseCost,
    basePrice,
    variants: new Map(input.variants.map((variant) => [variant.id, { cost: variant.price, price: sellingPrice(variant.price, factor), adjustment: sellingPrice(variant.price, factor) - basePrice }]))
  };
}
