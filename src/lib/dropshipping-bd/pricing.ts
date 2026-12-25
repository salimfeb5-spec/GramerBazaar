/**
 * Selling prices for Dropshipping.com.bd products (whole Taka, ৳).
 * Supplier rule (documentation, "Create order"): each piece must sell for at least the buying price
 * (sale_price) + 10%; lower prices make the order stop in "pending_review". So:
 *   minimum = ceil(cost × 1.10)
 *   default = the supplier's suggested price when it meets the minimum, else ceil(cost × (1 + markup%)),
 *             and never below the minimum.
 */
export const DSBD_MIN_MARGIN = 0.1;

export function dsbdMinimumPrice(cost: number) {
  return cost > 0 ? Math.ceil(cost * (1 + DSBD_MIN_MARGIN) - 1e-9) : 0;
}

export function dsbdDefaultPrice(cost: number, suggestedPrice: number | null, markupPercent: number) {
  const minimum = dsbdMinimumPrice(cost);
  if (!(cost > 0)) return 0;
  if (suggestedPrice !== null && suggestedPrice >= minimum) return suggestedPrice;
  return Math.max(minimum, Math.ceil(cost * (1 + Math.max(0, markupPercent) / 100) - 1e-9));
}

/** Validation for an admin-entered selling price: null = OK, otherwise the reason. */
export function dsbdPriceProblem(price: number, cost: number) {
  if (!Number.isInteger(price) || price <= 0) return "Enter the selling price in whole Taka.";
  if (price > 10_000_000) return "That price is too high.";
  const minimum = dsbdMinimumPrice(cost);
  if (price < minimum) return `The supplier requires at least ৳${minimum} (buying price ৳${cost} + 10%).`;
  return null;
}
