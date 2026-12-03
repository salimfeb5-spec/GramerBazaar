/**
 * Customer payment methods are filtered by vendor capability.
 *
 *   Card / Apple Pay / Google Pay   always offered (Stripe Connect is required for every vendor)
 *   PayPal / Venmo / Pay Later      offered only when EVERY vendor in the cart has a verified
 *                                   PayPal account, so a PayPal payment can be paid out to each
 *                                   vendor through PayPal end-to-end (no processor switching,
 *                                   no Stripe fallback, no extra transfer fees). Marketplace-owned
 *                                   stores always qualify: they receive no payout.
 *
 * Applies on the product page, cart, checkout page and (enforced) in the checkout API.
 */
import { prisma } from "@/lib/prisma";
import { PAYPAL_UNAVAILABLE_MESSAGE, PAYPAL_UNAVAILABLE_PRODUCT_MESSAGE } from "@/lib/payment-availability-messages";

export { PAYPAL_UNAVAILABLE_MESSAGE, PAYPAL_UNAVAILABLE_PRODUCT_MESSAGE };

export type PayPalCapableVendor = { paypalEmail: string | null; paypalVerifiedAt: Date | null; isMarketplaceOwned?: boolean | null };

/**
 * True when PayPal, Venmo and Pay Later can be offered for this vendor's products: the vendor has a
 * verified PayPal account (paid out through PayPal Payouts), or the store is owned by GramerBazaar itself
 * (the PayPal payment already lands in the GramerBazaar PayPal account and there is no vendor payout).
 */
export function vendorSupportsPayPal(vendor: PayPalCapableVendor | null | undefined) {
  if (vendor?.isMarketplaceOwned) return true;
  return Boolean(vendor?.paypalEmail && vendor.paypalVerifiedAt);
}

export type CartPayPalAvailability = {
  available: boolean;
  /** Products whose vendor does not support PayPal (also unknown / inactive products). */
  unsupportedProductIds: string[];
  unsupportedVendorNames: string[];
};

/** PayPal methods are available only if every product's vendor supports PayPal. */
export async function getCartPayPalAvailability(productIds: string[]): Promise<CartPayPalAvailability> {
  const ids = [...new Set(productIds)].filter(Boolean);
  if (!ids.length) return { available: false, unsupportedProductIds: [], unsupportedVendorNames: [] };
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, vendor: { select: { name: true, paypalEmail: true, paypalVerifiedAt: true, isMarketplaceOwned: true } } }
  });
  const found = new Map(products.map((product) => [product.id, product]));
  const unsupportedProductIds: string[] = [];
  const unsupportedVendorNames = new Set<string>();
  for (const id of ids) {
    const product = found.get(id);
    if (!product || !vendorSupportsPayPal(product.vendor)) {
      unsupportedProductIds.push(id);
      if (product?.vendor?.name) unsupportedVendorNames.add(product.vendor.name);
    }
  }
  return { available: unsupportedProductIds.length === 0, unsupportedProductIds, unsupportedVendorNames: [...unsupportedVendorNames] };
}
