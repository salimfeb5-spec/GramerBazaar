/**
 * ResellAPI selling prices (whole Taka, ৳). ResellAPI publishes no minimum selling rule, so GramerBazaar's
 * own rule applies: the selling price must be above the supplier cost (no loss-making import).
 *   default = suggested price when it is above cost, else ceil(cost × (1 + markup%)).
 */
export function raMinimumPrice(cost: number) {
  return cost > 0 ? cost + 1 : 1;
}

export function raDefaultPrice(cost: number, suggestedPrice: number | null, markupPercent: number) {
  if (!(cost > 0)) return suggestedPrice && suggestedPrice > 0 ? suggestedPrice : 0;
  if (suggestedPrice !== null && suggestedPrice >= raMinimumPrice(cost)) return suggestedPrice;
  return Math.max(raMinimumPrice(cost), Math.ceil(cost * (1 + Math.max(0, markupPercent) / 100) - 1e-9));
}

export function raPriceProblem(price: number, cost: number) {
  if (!Number.isInteger(price) || price <= 0) return "Enter the selling price in whole Taka.";
  if (price > 10_000_000) return "That price is too high.";
  if (cost > 0 && price < raMinimumPrice(cost)) return `The selling price must be above the supplier cost ৳${cost} (at least ৳${raMinimumPrice(cost)}).`;
  return null;
}

/** Gross difference and margin before delivery and fees. */
export function raGross(price: number, cost: number) {
  const difference = price - cost;
  return { difference, margin: price > 0 ? Math.round((difference / price) * 1000) / 10 : 0 };
}
