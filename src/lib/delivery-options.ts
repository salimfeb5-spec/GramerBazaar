// Customer-facing international delivery options (Express / Standard / Economy).
// Client-safe: no supplier data. Internal carrier/method names never leave the server; customers see
// the tier, a known carrier brand (DHL, FedEx …) when there is one, the fee in BDT and an arrival estimate.

export const SHIPPING_TIERS = ["EXPRESS", "STANDARD", "ECONOMY"] as const;
export type ShippingTier = (typeof SHIPPING_TIERS)[number];

export const TIER_INFO: Record<ShippingTier, { icon: string; label: string; defaultDays: [number, number]; examples: string }> = {
  EXPRESS: { icon: "🚀", label: "Express Delivery", defaultDays: [5, 7], examples: "DHL, FedEx, UPS" },
  STANDARD: { icon: "📦", label: "Standard Delivery", defaultDays: [12, 45], examples: "PostNL, postal services" },
  ECONOMY: { icon: "🌍", label: "Economy Delivery", defaultDays: [20, 60], examples: "Economy lines" }
};

/** What the storefront receives for one delivery option. */
export type DeliveryOptionView = {
  tier: ShippingTier;
  /** Fee per item in BDT (whole Taka). */
  feeBdt: number;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
  processingDaysMin: number;
  processingDaysMax: number;
  /** Known carrier brand for display, or null. Never a supplier-specific method name. */
  carrier: string | null;
  isDefault: boolean;
};

export function isShippingTier(value: unknown): value is ShippingTier {
  return typeof value === "string" && (SHIPPING_TIERS as readonly string[]).includes(value);
}

// Carrier brands safe to show. Anything else (including supplier-branded lines) shows no carrier name.
const KNOWN_CARRIERS: Array<[RegExp, string]> = [
  [/\bDHL\b/i, "DHL"], [/\bFed\s?Ex\b/i, "FedEx"], [/\bUPS\b/i, "UPS"], [/\bTNT\b/i, "TNT"], [/\bAramex\b/i, "Aramex"],
  [/\bPost\s?NL\b/i, "PostNL"], [/\bEMS\b/i, "EMS"], [/\bUSPS\b/i, "USPS"], [/\bRoyal\s?Mail\b/i, "Royal Mail"],
  [/\bYun\s?Express\b/i, "YunExpress"], [/\bSF\s?Express\b/i, "SF Express"]
];

/** Public carrier brand for an internal method name, or null when it has none we can show. */
export function publicCarrierLabel(methodName: string | null | undefined) {
  if (!methodName) return null;
  for (const [pattern, label] of KNOWN_CARRIERS) if (pattern.test(methodName)) return label;
  return null;
}

/** The option used when the customer has not chosen one: the product's default, else Standard, else the cheapest. */
export function defaultDeliveryOption<T extends { tier: ShippingTier; isDefault: boolean; feeBdt: number }>(options: T[]): T | null {
  return options.find((option) => option.isDefault)
    ?? options.find((option) => option.tier === "STANDARD")
    ?? [...options].sort((a, b) => a.feeBdt - b.feeBdt)[0]
    ?? null;
}

export function selectedDeliveryOption<T extends { tier: ShippingTier; isDefault: boolean; feeBdt: number }>(options: T[], tier: ShippingTier | null | undefined): T | null {
  return (tier ? options.find((option) => option.tier === tier) : undefined) ?? defaultDeliveryOption(options);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Arrival window: today + processing + delivery days (min and max). */
export function estimatedArrival(option: Pick<DeliveryOptionView, "deliveryDaysMin" | "deliveryDaysMax" | "processingDaysMin" | "processingDaysMax">, from: Date = new Date()) {
  const earliest = new Date(from.getTime() + (option.processingDaysMin + option.deliveryDaysMin) * DAY_MS);
  const latest = new Date(from.getTime() + (option.processingDaysMax + option.deliveryDaysMax) * DAY_MS);
  return { earliest, latest };
}

/** "12 Jan – 3 Feb" in the customer's language (Bengali digits for bn). Dhaka time. */
export function formatArrivalRange(range: { earliest: Date; latest: Date }, locale: "bn" | "en") {
  const format = new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dhaka" });
  return `${format.format(range.earliest)} – ${format.format(range.latest)}`;
}
