/**
 * Customer-facing carrier for a CJ shipment. Customers only ever see USPS, UPS, FedEx, DHL or
 * "Standard Shipping" — never a CJ logistics product name (CJPacket, CJ Express, ...), never a CJ link.
 */
export type CustomerCarrier = { carrier: "USPS" | "UPS" | "FEDEX" | "DHL" | "OTHER"; label: string; trackingNumber: string };

export const STANDARD_SHIPPING_LABEL = "Standard Shipping";

const PATTERNS: Array<[CustomerCarrier["carrier"], RegExp, string]> = [
  ["USPS", /\busps\b|united states postal|us postal/i, "USPS"],
  ["UPS", /\bups\b|united parcel/i, "UPS"],
  ["FEDEX", /fed\s?ex|federal express/i, "FedEx"],
  ["DHL", /\bdhl\b/i, "DHL"]
];

function matchCarrier(name: string | null | undefined) {
  if (!name) return null;
  for (const [carrier, pattern, label] of PATTERNS) if (pattern.test(name)) return { carrier, label };
  return null;
}

/** USPS 9x/420-prefixed, UPS 1Z, FedEx 12/15/20/22 digits. Used only when CJ names no carrier. */
function carrierFromNumber(trackingNumber: string) {
  const value = trackingNumber.replace(/\s+/g, "").toUpperCase();
  if (/^1Z[0-9A-Z]{16}$/.test(value)) return { carrier: "UPS" as const, label: "UPS" };
  if (/^(94|93|92|95|420\d{5,9}9[2-5])\d{18,24}$/.test(value)) return { carrier: "USPS" as const, label: "USPS" };
  return null;
}

/**
 * Picks the best customer-facing carrier and tracking number.
 * Preference: last-mile carrier + its number (what the customer's mailman scans) → CJ trackingProvider →
 * tracking-number format → "Standard Shipping". A CJ logistics product name (e.g. "USPS+") is NOT used:
 * with a CJ tracking number it would send the customer to a carrier page that cannot find the parcel.
 */
export function resolveCustomerCarrier(input: {
  trackNumber?: string | null;
  trackingProvider?: string | null;
  logisticName?: string | null;
  lastMileCarrier?: string | null;
  lastTrackNumber?: string | null;
}): CustomerCarrier | null {
  const lastMile = matchCarrier(input.lastMileCarrier);
  const lastNumber = input.lastTrackNumber?.trim();
  if (lastMile && lastNumber) return { ...lastMile, trackingNumber: lastNumber };
  const number = input.trackNumber?.trim() || lastNumber;
  if (!number) return null;
  const named = matchCarrier(input.trackingProvider) ?? carrierFromNumber(number);
  if (named) return { ...named, trackingNumber: number };
  return { carrier: "OTHER", label: STANDARD_SHIPPING_LABEL, trackingNumber: number };
}
