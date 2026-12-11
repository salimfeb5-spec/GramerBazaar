/**
 * Daraz / Amazon style pricing: Original Price (Product.compareAt) and Selling Price (Product.price).
 * A discount is shown only when the original price is higher than the selling price.
 *   Discount % = ((Original − Selling) / Original) × 100, rounded to a whole number.
 * Products without an original price keep working exactly as before (no badge, no strikethrough).
 */
export function discountPercent(originalPrice: number | null | undefined, sellingPrice: number) {
  if (originalPrice === null || originalPrice === undefined || !Number.isFinite(originalPrice) || !Number.isFinite(sellingPrice)) return 0;
  if (!(originalPrice > sellingPrice) || !(sellingPrice >= 0)) return 0;
  return Math.round(((originalPrice - sellingPrice) / originalPrice) * 100);
}

/** What to show for a price: the selling price, plus the struck-through original and the % when discounted. */
export function priceDisplay(sellingPrice: number, originalPrice: number | null | undefined, adjustment = 0) {
  const selling = sellingPrice + adjustment;
  const percent = discountPercent(originalPrice, sellingPrice);
  return percent > 0 && originalPrice ? { selling, original: originalPrice + adjustment, percent } : { selling, original: null, percent: 0 };
}
