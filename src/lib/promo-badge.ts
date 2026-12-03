import type { ProductPromoBadge } from "@prisma/client";

/**
 * Optional promotional badge per product, picked by the vendor (Add / Edit Product).
 * Display only: shown top-right on product cards (home, featured, category, search, vendor pages)
 * and on the product page. It never changes price, inventory or approval.
 */
export const PROMO_BADGES = [
  "CLEARANCE",
  "OFFER_20",
  "OFFER_30",
  "OFFER_50",
  "BLACK_FRIDAY",
  "CHRISTMAS",
  "THANKSGIVING"
] as const satisfies readonly ProductPromoBadge[];

export type PromoBadge = (typeof PROMO_BADGES)[number];

export const promoBadgeLabels: Record<PromoBadge, string> = {
  CLEARANCE: "Clearance",
  OFFER_20: "20% Offer",
  OFFER_30: "30% Offer",
  OFFER_50: "50% Offer",
  BLACK_FRIDAY: "Black Friday",
  CHRISTMAS: "Christmas Offer",
  THANKSGIVING: "Thanksgiving Offer"
};

export function isPromoBadge(value: unknown): value is PromoBadge {
  return typeof value === "string" && (PROMO_BADGES as readonly string[]).includes(value);
}

/**
 * Form / JSON input → stored value. "" / "NONE" / null → null (no badge); a missing field → undefined
 * (keep the saved value); anything else unknown → "invalid".
 */
export function parsePromoBadgeInput(value: unknown): PromoBadge | null | undefined | "invalid" {
  if (value === undefined) return undefined;
  if (value === null || value === "" || value === "NONE") return null;
  return isPromoBadge(value) ? value : "invalid";
}

/** Label for a stored value, or undefined when the product has no badge. */
export function promoBadgeLabel(value: string | null | undefined) {
  return isPromoBadge(value) ? promoBadgeLabels[value] : undefined;
}
