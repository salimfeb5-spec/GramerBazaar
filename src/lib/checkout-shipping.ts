/**
 * Checkout shipping rules — shared by the live quote (/api/checkout/shipping-quote)
 * and order placement (/api/checkout) so both always apply the same rules.
 *
 *  - shippingIncluded === true  → free shipping for that product (৳0).
 *  - shippingIncluded === false → customer pays shipping, rated by the internal
 *    courier-style calculator (inside / outside Dhaka, per kg) using product weight × quantity,
 *    the vendor's business address (origin) and the customer's address (destination). One box per vendor.
 *  - Products with international delivery options (ProductShippingOption: Express / Standard / Economy)
 *    charge the chosen option's fee per item (default option when none was chosen); they are not
 *    rated by the local courier calculator.
 *  - A paid-shipping product is NEVER silently shipped for ৳0. If it can't be rated,
 *    checkout is blocked unless an admin has set a fallback rate (SiteSetting
 *    "shippingFallbackRate" or env SHIPPING_FALLBACK_RATE, in Taka per vendor shipment).
 */
import { prisma } from "@/lib/prisma";
import { calculateInternalShippingRate } from "@/lib/internal-shipping";
import { convertWeight, type WeightUnit } from "@/lib/shipping-calculation";
import { vendorShippingAddressProblems } from "@/lib/vendor-shipping-address";
import { MARKET_COUNTRY } from "@/lib/market";
import { selectedDeliveryOption, type ShippingTier } from "@/lib/delivery-options";
export const SHIPPING_ORIGIN_MISSING_MESSAGE = "This product cannot be shipped because the seller's shipping address is missing. Please contact the seller.";
/** e.g. "...seller's shipping address is incomplete (Vendor ZIP code missing). Please contact the seller." */
export function shippingOriginIncompleteMessage(problems: string[]) {
  return problems.length
    ? `This product cannot be shipped because the seller's shipping address is incomplete (${problems.join(", ")}). Please contact the seller.`
    : SHIPPING_ORIGIN_MISSING_MESSAGE;
}

/** Why a vendor package could not be rated. Seller-data problems get a "contact the seller" message. */
export type ShippingFailureKind = "weight_missing" | "origin_missing" | "carrier_error";

class ShippingRateError extends Error {
  constructor(readonly kind: ShippingFailureKind, message: string, readonly productIds: string[] = [], readonly details: string[] = []) {
    super(message);
    this.name = "ShippingRateError";
  }
}
export const SHIPPING_ADDRESS_MESSAGE = "Enter your street address, city / district and division to calculate shipping.";
export const SHIPPING_FALLBACK_SETTING_KEY = "shippingFallbackRate";

/** A paid-shipping product could not be rated and no fallback rate is configured. */
export class ShippingUnavailableError extends Error {
  constructor(readonly productIds: string[], readonly productNames: string[], readonly reason: string, readonly kind: ShippingFailureKind = "carrier_error", readonly details: string[] = []) {
    const names = productNames.length ? `${productNames.join(", ")}: ` : "";
super(
  kind === "weight_missing"
    ? `${names}This product cannot be shipped because shipping weight is missing. Please ask the seller to enter the product weight.`
    : kind === "origin_missing"
      ? `${names}${shippingOriginIncompleteMessage(details)}`
      : `FAILURE (${kind}) ${reason}`
);
    this.name = "ShippingUnavailableError";
  }
}

/** The customer's address is missing something carriers need. */
export class ShippingAddressIncompleteError extends Error {
  constructor() {
    super(SHIPPING_ADDRESS_MESSAGE);
    this.name = "ShippingAddressIncompleteError";
  }
}

type DecimalLike = { toString(): string } | number | null;

export type ShippingProduct = {
  id: string;
  name: string;
  vendorId: string | null;
  shippingIncluded: boolean;
  shippingLength: DecimalLike;
  shippingWidth: DecimalLike;
  shippingHeight: DecimalLike;
  shippingWeight: DecimalLike;
  // Nullable in the database; NULL (or an unknown value) is treated as cm / g.
  lengthUnit: string | null;
  widthUnit: string | null;
  heightUnit: string | null;
  weightUnit: string | null;
  /** International delivery options; when present they replace the local courier rate. */
  shippingOptions?: Array<{ tier: ShippingTier; costBdt: DecimalLike; methodName: string; isDefault: boolean }>;
  /** Set for products fulfilled from a partner warehouse in Dhaka (DropBazar BD): same courier rates, Dhaka origin. */
  dropbazarLink?: { id: string } | null;
};

export const shippingProductSelect = {
  id: true,
  name: true,
  vendorId: true,
  shippingIncluded: true,
  shippingLength: true,
  shippingWidth: true,
  shippingHeight: true,
  shippingWeight: true,
  lengthUnit: true,
  widthUnit: true,
  heightUnit: true,
  weightUnit: true,
  shippingOptions: { select: { tier: true, costBdt: true, methodName: true, isDefault: true } },
  dropbazarLink: { select: { id: true } }
} as const;

/** Ship-from place for partner-warehouse products (DROPBAZAR_ORIGIN_CITY / _DIVISION, default Dhaka). */
export function partnerWarehouseOrigin(env: Record<string, string | undefined> = process.env) {
  return { city: env.DROPBAZAR_ORIGIN_CITY?.trim() || "Dhaka", state: env.DROPBAZAR_ORIGIN_DIVISION?.trim() || "Dhaka" };
}

/** Delivery fee per product line for products with international delivery options. */
export type LineDelivery = { tier: ShippingTier; methodName: string; unitFee: number; total: number };

export type ShippingDestination = {
  recipientName?: string;
  phone?: string;
  addressLine?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  district?: string;
};

type VendorOrigin = {
  name: string;
  addressLine: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  countryCode: string | null;
};

/** Injectable for tests; production uses Prisma + internal shipping calculator. */
export type ShippingDeps = {
  findVendor: (vendorId: string) => Promise<VendorOrigin | null>;
  getFallbackRate: () => Promise<number | null>;
};

export async function getShippingFallbackRate(): Promise<number | null> {
  const parse = (value: string | null | undefined) => {
    if (value === null || value === undefined || value.trim() === "") return null;
    const rate = Number(value);
    return Number.isFinite(rate) && rate >= 0 ? Math.round(rate * 100) / 100 : null;
  };
  try {
    const setting = await prisma.siteSetting.findUnique({ where: { key: SHIPPING_FALLBACK_SETTING_KEY }, select: { value: true } });
    const fromAdmin = parse(setting?.value);
    if (fromAdmin !== null) return fromAdmin;
  } catch (error) {
    console.warn("[shipping] Could not read shipping fallback setting.", error);
  }
  return parse(process.env.SHIPPING_FALLBACK_RATE);
}

const defaultDeps: ShippingDeps = {
  findVendor: (vendorId) => prisma.vendor.findUnique({
    where: { id: vendorId },
    select: { name: true, addressLine: true, addressLine2: true, city: true, state: true, postalCode: true, countryCode: true }
  }),
  getFallbackRate: getShippingFallbackRate,
};

const positive = (value: DecimalLike) => {
  const number = value === null ? Number.NaN : Number(value.toString());
  return Number.isFinite(number) && number > 0 ? number : null;
};

export type ShippingQuote = {
  /** Shipping per vendor (only real vendor ids), for VendorShippingAllocation. */
  vendorShippingCosts: Map<string, number>;
  totalShippingCost: number;
  freeShippingProductIds: string[];
  paidShippingProductIds: string[];
  /** Vendor groups priced with the admin fallback rate instead of EasyPost. */
  fallbackUsed: boolean;
  /** productId → chosen international delivery option and fee (only products with delivery options). */
  lineDelivery: Map<string, LineDelivery>;
};

/**
 * Quote shipping for the given products. `quantities` maps productId → units ordered.
 * Throws ShippingAddressIncompleteError or ShippingUnavailableError.
 */
export async function quoteShipping(
  products: ShippingProduct[],
  quantities: Map<string, number>,
  destination: ShippingDestination,
  deps: ShippingDeps = defaultDeps,
  tiers: Map<string, ShippingTier> = new Map()
): Promise<ShippingQuote> {
  const hasOptions = (product: ShippingProduct) => Boolean(product.shippingOptions?.length);
  const freeShippingProductIds = products.filter((product) => product.shippingIncluded === true && !hasOptions(product)).map((product) => product.id);
  const optionProducts = products.filter(hasOptions);
  const paidProducts = products.filter((product) => product.shippingIncluded !== true && !hasOptions(product));
  const vendorShippingCosts = new Map<string, number>();
  for (const product of products) if (product.vendorId) vendorShippingCosts.set(product.vendorId, 0);

  const quote: ShippingQuote = {
    vendorShippingCosts,
    totalShippingCost: 0,
    freeShippingProductIds,
    paidShippingProductIds: [...optionProducts, ...paidProducts].map((product) => product.id),
    fallbackUsed: false,
    lineDelivery: new Map()
  };

  // International delivery options: chosen (or default) option's fee × quantity, no address needed to price it.
  for (const product of optionProducts) {
    const options = product.shippingOptions!.map((option) => ({ ...option, feeBdt: Number(option.costBdt?.toString() ?? Number.NaN) }));
    const option = selectedDeliveryOption(options, tiers.get(product.id));
    if (!option || !Number.isFinite(option.feeBdt) || option.feeBdt < 0) {
      const unavailable = new ShippingUnavailableError([product.id], [product.name], "No delivery option is available for this product.", "carrier_error");
      unavailable.message = `${product.name}: This product cannot be delivered right now. Please remove it from your cart.`;
      throw unavailable;
    }
    const quantity = quantities.get(product.id) ?? 1;
    const total = Math.round(option.feeBdt * quantity * 100) / 100;
    quote.lineDelivery.set(product.id, { tier: option.tier, methodName: option.methodName, unitFee: option.feeBdt, total });
    if (product.vendorId) vendorShippingCosts.set(product.vendorId, Math.round(((vendorShippingCosts.get(product.vendorId) ?? 0) + total) * 100) / 100);
    quote.totalShippingCost = Math.round((quote.totalShippingCost + total) * 100) / 100;
  }
  if (!paidProducts.length) return quote;

  // Bangladeshi couriers do not need a postal code; other countries still do.
  const postalRequired = (destination.country?.trim().toUpperCase() || MARKET_COUNTRY) !== "BD";
  if (!destination.addressLine?.trim() || !destination.city?.trim() || !destination.state?.trim() || (postalRequired && !destination.postalCode?.trim())) {
    throw new ShippingAddressIncompleteError();
  }

  // One box per vendor; products without a vendor have no origin address.
  // One box per vendor (partner-warehouse items ship in their own box from the partner's warehouse).
  const groups = new Map<string, { vendorId: string | null; partner: boolean; products: ShippingProduct[] }>();
  for (const product of paidProducts) {
    const partner = Boolean(product.dropbazarLink);
    const key = `${partner ? "partner" : "vendor"}:${product.vendorId ?? ""}`;
    const entry = groups.get(key) ?? { vendorId: product.vendorId, partner, products: [] };
    entry.products.push(product);
    groups.set(key, entry);
  }

  let fallbackRate: number | null | undefined;
  for (const { vendorId, partner, products: group } of groups.values()) {
    let cost: number;
    try {
      cost = await rateVendorGroup(vendorId, group, quantities, destination, deps, partner ? partnerWarehouseOrigin() : null);
    } catch (error) {
      console.error("FULL SHIPPING ERROR:", error);
      const reason = error instanceof Error ? error.message : String(error);
      const kind: ShippingFailureKind = error instanceof ShippingRateError ? error.kind : "carrier_error";
      if (fallbackRate === undefined) fallbackRate = await deps.getFallbackRate();
      if (fallbackRate === null) {
        // Name only the products that caused the problem (e.g. the ones missing dimensions).
        const blocked = error instanceof ShippingRateError && error.productIds.length
          ? group.filter((product) => error.productIds.includes(product.id))
          : group;
        console.error(`[shipping] Could not rate vendor ${vendorId ?? "(none)"}; no fallback rate configured.`, {
          products: blocked.map((product) => product.id),
          kind,
          reason
        });
        throw new ShippingUnavailableError(blocked.map((product) => product.id), blocked.map((product) => product.name), reason, kind, error instanceof ShippingRateError ? error.details : []);
      }
      console.warn(`[shipping] Using fallback rate ৳${fallbackRate.toFixed(2)} for vendor ${vendorId ?? "(none)"}: ${reason}`);
      cost = fallbackRate;
      quote.fallbackUsed = true;
    }
    if (vendorId) vendorShippingCosts.set(vendorId, Math.round(((vendorShippingCosts.get(vendorId) ?? 0) + cost) * 100) / 100);
    quote.totalShippingCost = Math.round((quote.totalShippingCost + cost) * 100) / 100;
  }
  return quote;
}

function storedWeightUnit(unit: string | null): WeightUnit {
  return unit === "kg" || unit === "lb" ? unit : "g";
}

async function rateVendorGroup(
  vendorId: string | null,
  group: ShippingProduct[],
  quantities: Map<string, number>,
  destination: ShippingDestination,
  deps: ShippingDeps,
  originOverride: { city: string; state: string } | null = null
): Promise<number> {
  const groupIds = group.map((product) => product.id);
  // Checked in this order so the customer gets the most specific message:
  // seller data problems first ("contact the seller"), then our setup, then the carrier.
  if (!vendorId) throw new ShippingRateError("origin_missing", "Product has no vendor, so there is no ship-from address.", groupIds, ["Product has no vendor"]);

  // Weight is required for every paid-shipping product.
  const missingWeight = group.filter((product) => positive(product.shippingWeight) === null);
  if (missingWeight.length) {
    throw new ShippingRateError(
      "weight_missing",
      `Missing shipping weight: ${missingWeight.map((product) => product.id).join(", ")}`,
      missingWeight.map((product) => product.id)
    );
  }

  // Dimensions are optional — warn but do NOT block checkout.
  const missingDimensions = group.filter((product) =>
    [product.shippingLength, product.shippingWidth, product.shippingHeight].some((value) => positive(value) === null));
  if (missingDimensions.length) {
    console.warn(`[shipping] Missing dimensions for products, using weight only: ${missingDimensions.map((product) => product.id).join(", ")}`);
  }

  let origin = originOverride;
  if (!origin) {
    const vendor = await deps.findVendor(vendorId);
    const addressProblems = vendorShippingAddressProblems(vendor);
    if (!vendor || addressProblems.length) {
      throw new ShippingRateError("origin_missing", `Vendor ${vendorId} address: ${addressProblems.join(", ")}`, groupIds, addressProblems);
    }
    origin = { city: vendor.city ?? "", state: vendor.state ?? "" };
  }

  // Convert each product's stored weight to kilograms, sum across quantities.
  let totalWeightKg = 0;
  for (const product of group) {
    const quantity = quantities.get(product.id) ?? 1;
    const weightGrams = convertWeight(Number(product.shippingWeight), storedWeightUnit(product.weightUnit));
    totalWeightKg += (weightGrams / 1000) * quantity;
  }

  const rate = calculateInternalShippingRate({
    weightKg: totalWeightKg,
    origin,
    destination: { city: destination.city, state: destination.state, district: destination.district }
  });

  if (!Number.isFinite(rate.total) || rate.total < 0) {
    throw new Error(`Internal shipping returned an invalid rate (${rate.total}).`);
  }
  return rate.total;
}
