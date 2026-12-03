/**
 * Internal shipping calculator for GramerBazaar (Bangladesh).
 * No external shipping APIs. Courier-style pricing in Taka, the way Bangladeshi couriers
 * (Pathao, Steadfast, RedX, Sundarban…) charge: a base rate for the first kilogram by zone,
 * plus a per-kilogram charge after that.
 *
 * Zones
 *   INSIDE_DHAKA   destination is in Dhaka city/district, or origin and destination are the same city
 *   OUTSIDE_DHAKA  everywhere else in Bangladesh
 *
 * Defaults (override with environment variables, values in BDT):
 *   SHIPPING_INSIDE_DHAKA_RATE   70   first kg inside Dhaka / same city
 *   SHIPPING_OUTSIDE_DHAKA_RATE  130  first kg outside Dhaka
 *   SHIPPING_EXTRA_PER_KG        20   each additional started kg
 */

export type ShippingPlace = {
  city?: string | null;
  state?: string | null;
  district?: string | null;
};

export type ShippingRateInput = {
  weightKg: number;
  origin: ShippingPlace;
  destination: ShippingPlace;
};

export type ShippingZone = "INSIDE_DHAKA" | "OUTSIDE_DHAKA";

export type ShippingRateResult = {
  baseRate: number;
  extraKg: number;
  extraCharge: number;
  zone: ShippingZone;
  total: number;
};

function rateFromEnv(name: string, fallback: number) {
  const value = Number(process.env[name]?.trim());
  return Number.isFinite(value) && value >= 0 && process.env[name]?.trim() ? value : fallback;
}

export function shippingRates() {
  return {
    insideDhaka: rateFromEnv("SHIPPING_INSIDE_DHAKA_RATE", 70),
    outsideDhaka: rateFromEnv("SHIPPING_OUTSIDE_DHAKA_RATE", 130),
    extraPerKg: rateFromEnv("SHIPPING_EXTRA_PER_KG", 20)
  };
}

const normalize = (value: string | null | undefined) => (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const isDhaka = (value: string | null | undefined) => /\bdhaka\b/.test(normalize(value));

export function shippingZone(origin: ShippingPlace, destination: ShippingPlace): ShippingZone {
  if (isDhaka(destination.city) || isDhaka(destination.district)) return "INSIDE_DHAKA";
  const originCity = normalize(origin.city);
  if (originCity && originCity === normalize(destination.city)) return "INSIDE_DHAKA";
  return "OUTSIDE_DHAKA";
}

export function calculateInternalShippingRate(input: ShippingRateInput): ShippingRateResult {
  const { weightKg, origin, destination } = input;
  if (!Number.isFinite(weightKg) || weightKg <= 0) {
    throw new Error(`Invalid weight for shipping calculation: ${weightKg}`);
  }
  const rates = shippingRates();
  const zone = shippingZone(origin, destination);
  const baseRate = zone === "INSIDE_DHAKA" ? rates.insideDhaka : rates.outsideDhaka;
  const extraKg = Math.max(0, Math.ceil(weightKg - 1));
  const extraCharge = extraKg * rates.extraPerKg;
  const total = Math.round((baseRate + extraCharge) * 100) / 100;
  return { baseRate, extraKg, extraCharge, zone, total };
}
