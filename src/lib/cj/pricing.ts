/**
 * CJ selling price (Phase 1 rule, agreed 2026-11-28):
 *   Selling Price = (CJ Product Cost + Estimated CJ Shipping Cost) × (1 + markup%)
 *   e.g. ($20 + $5) × 1.40 = $35.00
 * Integer-cent arithmetic so results never drift by a cent. Admin-only values: never sent to customers.
 */
export const DEFAULT_CJ_MARKUP_PERCENT = 40;
export const CJ_MARKUP_PRESETS = [10, 15, 20, 30, 40, 50] as const;
export const MAX_CJ_MARKUP_PERCENT = 500;

const toCents = (dollars: number) => Math.round(dollars * 100);

export function isValidMarkupPercent(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= MAX_CJ_MARKUP_PERCENT && Math.round(value * 100) === value * 100;
}

export function cjSellingPrice(productCost: number, shippingCost: number, markupPercent: number) {
  if (!Number.isFinite(productCost) || productCost < 0) throw new Error("CJ product cost must be zero or more.");
  if (!Number.isFinite(shippingCost) || shippingCost < 0) throw new Error("CJ shipping cost must be zero or more.");
  if (!isValidMarkupPercent(markupPercent)) throw new Error(`Markup must be between 0% and ${MAX_CJ_MARKUP_PERCENT}%.`);
  const baseCents = toCents(productCost) + toCents(shippingCost);
  // Markup kept in hundredths of a percent: 40% → 4000, so (base × (10000 + 4000)) / 10000.
  const priceCents = Math.round((baseCents * (10_000 + Math.round(markupPercent * 100))) / 10_000);
  return priceCents / 100;
}

/** Admin breakdown for the import preview and CJ Orders page. */
export function cjPriceBreakdown(productCost: number, shippingCost: number, markupPercent: number) {
  const price = cjSellingPrice(productCost, shippingCost, markupPercent);
  const totalCost = (toCents(productCost) + toCents(shippingCost)) / 100;
  return { productCost, shippingCost, totalCost, markupPercent, markupAmount: Math.round((price - totalCost) * 100) / 100, sellingPrice: price };
}
