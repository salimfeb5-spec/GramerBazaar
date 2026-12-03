import { CircleCheck } from "lucide-react";

/**
 * Orange 3D badge shown only when the vendor marked "Shipping Cost Included".
 * Styles: `.shipping-included-badge` in globals.css (gradient #FF8A00 → #FF5E00, gloss, shadow).
 */
export function ShippingIncludedBadge({ label = "Shipping Included", size = "small" }: { label?: string; size?: "small" | "large" }) {
  const large = size === "large";
  return (
    <span className={`shipping-included-badge${large ? " shipping-included-badge-large" : ""}`}>
      <CircleCheck size={large ? 17 : 13} strokeWidth={2.5} aria-hidden="true" />
      {label}
    </span>
  );
}
