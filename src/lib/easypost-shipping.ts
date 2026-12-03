/**
 * Shipping cost calculator using the EasyPost API.
 * Gets shipping rates from USPS, UPS, and FedEx carriers.
 *
 * UNITS
 * Vendors enter dimensions in cm / in / ft and weight in g / kg / lb, and those
 * values are stored in the database exactly as entered. EasyPost's Parcel
 * object, however, ONLY accepts:
 *   - length, width, height  → INCHES
 *   - weight                 → OUNCES
 * All conversion happens in this file, immediately before the EasyPost request.
 * Nothing here changes stored values or vendor input fields.
 */

import type { DimensionUnit, WeightUnit } from "./shipping-calculation";

export type { DimensionUnit, WeightUnit };

interface EasyPostAddress {
  name: string;
  street1: string;
  street2?: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  phone?: string;
}

/** EasyPost Parcel: dimensions in inches, weight in ounces. */
interface EasyPostParcel {
  length: number;
  width: number;
  height: number;
  weight: number;
}

interface EasyPostShipment {
  to_address: EasyPostAddress;
  from_address: EasyPostAddress;
  parcel: EasyPostParcel;
}

interface EasyPostRate {
  id: string;
  object: string;
  carrier: string;
  service: string;
  rate: string;
  currency: string;
  created_at: string;
  updated_at: string;
}

interface EasyPostShipmentResponse {
  id: string;
  object: string;
  reference?: string;
  status?: string;
  rates: EasyPostRate[];
  messages?: Array<{
    type: string;
    message: string;
  }>;
}

const apiBaseUrl = "https://api.easypost.com/v2";

/* ------------------------------------------------------------------ */
/* Unit conversion (vendor units → EasyPost units)                     */
/* ------------------------------------------------------------------ */

/** Exact definitions: 1 in = 2.54 cm (international inch), 1 ft = 12 in. */
const CENTIMETERS_PER_INCH = 2.54;
const INCHES_PER_FOOT = 12;

/** Exact definitions: 1 lb = 16 oz, 1 oz = 28.349523125 g (avoirdupois). */
const OUNCES_PER_POUND = 16;
const GRAMS_PER_OUNCE = 28.349523125;

/**
 * EasyPost accepts up to one decimal place. We round UP to the next 0.1 so a
 * parcel is never declared smaller or lighter than it is (carriers re-bill
 * under-declared parcels). 0.1 is also the smallest value EasyPost accepts.
 */
const PRECISION_STEP = 0.1;
function roundUpForCarrier(value: number) {
  // Small epsilon stops float noise (e.g. 3.0000000001) from rounding 3.0 up to 3.1.
  return Math.max(PRECISION_STEP, Math.ceil(value / PRECISION_STEP - 1e-9) * PRECISION_STEP);
}

/**
 * Stored units are nullable in the database ("Product"."lengthUnit" etc. are TEXT NULL
 * DEFAULT 'cm' / 'g') and may be in any case ("CM", "cm", "In", "LB" …).
 * NULL or blank means the database default: centimetres and grams. This is the single
 * place stored units are interpreted, so callers pass them through unchanged.
 */
export const DEFAULT_DIMENSION_UNIT: DimensionUnit = "cm";
export const DEFAULT_WEIGHT_UNIT: WeightUnit = "g";

function normalizeDimensionUnit(unit: string | null | undefined): DimensionUnit {
  const value = unit?.trim().toLowerCase() || DEFAULT_DIMENSION_UNIT;
  if (value === "cm" || value === "in" || value === "ft") return value;
  throw new Error(`Unsupported dimension unit "${unit}". Expected cm, in or ft.`);
}

function normalizeWeightUnit(unit: string | null | undefined): WeightUnit {
  const value = unit?.trim().toLowerCase() || DEFAULT_WEIGHT_UNIT;
  if (value === "g" || value === "kg" || value === "lb") return value;
  throw new Error(`Unsupported weight unit "${unit}". Expected g, kg or lb.`);
}

/**
 * Convert a length to inches.
 *   cm → in : inches = cm ÷ 2.54
 *   ft → in : inches = ft × 12
 *   in → in : unchanged
 */
export function dimensionToInches(value: number, unit: string | null | undefined): number {
  switch (normalizeDimensionUnit(unit)) {
    case "cm":
      return value / CENTIMETERS_PER_INCH;
    case "ft":
      return value * INCHES_PER_FOOT;
    case "in":
      return value;
  }
}

/**
 * Convert a weight to ounces.
 *   g  → oz : ounces = g ÷ 28.349523125
 *   kg → oz : ounces = kg × 1000 ÷ 28.349523125   (≈ kg × 35.27396)
 *   lb → oz : ounces = lb × 16
 */
export function weightToOunces(value: number, unit: string | null | undefined): number {
  switch (normalizeWeightUnit(unit)) {
    case "g":
      return value / GRAMS_PER_OUNCE;
    case "kg":
      return (value * 1000) / GRAMS_PER_OUNCE;
    case "lb":
      return value * OUNCES_PER_POUND;
  }
}

/* ------------------------------------------------------------------ */
/* Parcel building                                                     */
/* ------------------------------------------------------------------ */

/** One product line exactly as stored (vendor units). */
export interface ShippingItem {
  length: number;
  width: number;
  height: number;
  weight: number;
  /** As stored: NULL / any case allowed; normalized when converting. */
  lengthUnit: string | null;
  widthUnit: string | null;
  heightUnit: string | null;
  weightUnit: string | null;
  /** Units ordered; weight is multiplied by this. Defaults to 1. */
  quantity?: number;
}

function assertPositive(name: string, value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid shipping ${name}: ${value}. Every product needs a length, width, height and weight greater than 0.`);
  }
}

/**
 * Build one EasyPost parcel (inches / ounces) from products with mixed units.
 * Each product is converted to inches/ounces FIRST, then combined, so products
 * entered in different units are compared correctly.
 *
 * Packing estimate (one box per vendor):
 *   - each unit's sides are sorted longest → shortest;
 *   - box length = longest side of any unit, box width = second-longest side of any unit;
 *   - box height = units stacked flat: sum of every unit's shortest side × quantity;
 *   - weight = sum of every unit's weight × quantity.
 * So 3 × (12 × 8 × 4 in, 2 lb) is rated as one 12 × 8 × 12 in, 96 oz box.
 */
export function buildEasyPostParcel(items: ShippingItem[]): EasyPostParcel {
  if (!items.length) throw new Error("No products with shipping dimensions to rate.");
  let length = 0;
  let width = 0;
  let height = 0;
  let weight = 0;

  for (const item of items) {
    const quantity = item.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1) throw new Error(`Invalid quantity for shipping: ${quantity}.`);
    assertPositive("length", item.length);
    assertPositive("width", item.width);
    assertPositive("height", item.height);
    assertPositive("weight", item.weight);

    const [longest, middle, shortest] = [
      dimensionToInches(item.length, item.lengthUnit),
      dimensionToInches(item.width, item.widthUnit),
      dimensionToInches(item.height, item.heightUnit)
    ].sort((a, b) => b - a);
    length = Math.max(length, longest);
    width = Math.max(width, middle);
    height += shortest * quantity;
    weight += weightToOunces(item.weight, item.weightUnit) * quantity;
  }

  const parcel = {
    length: roundUpForCarrier(length),
    width: roundUpForCarrier(width),
    height: roundUpForCarrier(height),
    weight: roundUpForCarrier(weight)
  };
  // Final guard: never send NaN/Infinity/0 to EasyPost.
  assertPositive("length (in)", parcel.length);
  assertPositive("width (in)", parcel.width);
  assertPositive("height (in)", parcel.height);
  assertPositive("weight (oz)", parcel.weight);
  return parcel;
}

/* ------------------------------------------------------------------ */
/* Rates                                                               */
/* ------------------------------------------------------------------ */

type ShippingAddressInput = {
  name: string;
  street: string;
  street2?: string;
  city: string;
  state: string;
  zip: string;
  country?: string;
  phone?: string;
};

function toEasyPostAddress(address: ShippingAddressInput): EasyPostAddress {
  return {
    name: address.name,
    street1: address.street,
    ...(address.street2?.trim() ? { street2: address.street2.trim() } : {}),
    city: address.city,
    state: address.state,
    zip: address.zip,
    country: address.country || "US",
    ...(address.phone?.trim() ? { phone: address.phone.trim() } : {})
  };
}

/**
 * Get the lowest shipping cost from available carriers.
 * Pass `items` (preferred: one entry per product, in the vendor's own units)
 * or a single pre-combined `dimensions` object (also in vendor units).
 * Returns the rate in USD cents.
 */
export async function getShippingCost(input: {
  toAddress: ShippingAddressInput;
  fromAddress: ShippingAddressInput;
  items?: ShippingItem[];
  dimensions?: Omit<ShippingItem, "quantity">;
}): Promise<number> {
  const apiKey = process.env.EASYPOST_API_KEY;
  if (!apiKey) {
    throw new Error("EasyPost is not configured. Set EASYPOST_API_KEY.");
  }

  const items = input.items ?? (input.dimensions ? [input.dimensions] : []);
  // Converted to inches / ounces here — the only place parcels are built.
  const parcel = buildEasyPostParcel(items);

  const shipment: EasyPostShipment = {
    to_address: toEasyPostAddress(input.toAddress),
    from_address: toEasyPostAddress(input.fromAddress),
    parcel
  };

  const authorization = Buffer.from(`${apiKey}:`).toString("base64");

  try {
    const response = await fetch(`${apiBaseUrl}/shipments`, {
      method: "POST",
      headers: {
        authorization: `Basic ${authorization}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ shipment }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store"
    });

    const body: unknown = await response.json().catch(() => null);

    if (!response.ok) {
      const message =
        typeof body === "object" &&
        body !== null &&
        "error" in body &&
        typeof body.error === "object" &&
        body.error !== null &&
        "message" in body.error &&
        typeof body.error.message === "string"
          ? body.error.message
          : `EasyPost shipment rate request failed (${response.status}).`;
      throw new Error(message);
    }

    const shipmentResponse = body as EasyPostShipmentResponse;

    if (!shipmentResponse.rates || !Array.isArray(shipmentResponse.rates) || shipmentResponse.rates.length === 0) {
      const carrierMessages = shipmentResponse.messages?.map((item) => item.message).filter(Boolean).join("; ");
      throw new Error(`No shipping rates available for this destination.${carrierMessages ? ` ${carrierMessages}` : ""}`);
    }

    // Filter for USPS, UPS, and FedEx only (case-insensitive: EasyPost returns "FedEx").
    const supportedCarriers = ["USPS", "UPS", "FEDEX"];
    const supportedRates = shipmentResponse.rates.filter((rate) =>
      supportedCarriers.includes(rate.carrier.toUpperCase()) &&
      (rate.currency || "USD").toUpperCase() === "USD" &&
      Number.isFinite(Number.parseFloat(rate.rate))
    );

    if (supportedRates.length === 0) {
      throw new Error("No supported carrier rates available (USPS, UPS, FedEx).");
    }

    const lowestRate = supportedRates.reduce((min, rate) =>
      Number.parseFloat(rate.rate) < Number.parseFloat(min.rate) ? rate : min
    );

    // Convert dollars to cents (USD).
    return Math.round(Number.parseFloat(lowestRate.rate) * 100);
  } catch (error) {
    if (error instanceof Error) {
      if (error.name === "TimeoutError" || error.name === "AbortError") {
        throw new Error("EasyPost did not respond within 15 seconds.");
      }
      throw error;
    }
    throw new Error("Failed to calculate shipping cost. Please try again.");
  }
}

/**
 * Estimate shipping cost without actually creating a shipment.
 * This is a lightweight alternative for UI display.
 */
export async function estimateShippingCost(input: {
  toAddress: {
    state: string;
    zip: string;
  };
  weight: number; // in grams
}): Promise<number | null> {
  // Placeholder: a full quote is calculated at checkout.
  void input;
  return null;
}
