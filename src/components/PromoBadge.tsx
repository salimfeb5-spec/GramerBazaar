/**
 * Vendor promotion label ("Clearance", "20% Offer", "Black Friday", …): red, white bold text, rounded.
 * Card: top-right of the product image, under the wishlist heart. Detail: top-right of the gallery.
 */
export function PromoBadge({ label, placement }: { label: string; placement: "card" | "detail" }) {
  return <span className={`promo-badge promo-badge-${placement}`}><span className="sr-only">Promotion: </span>{label}</span>;
}
