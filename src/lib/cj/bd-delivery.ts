/**
 * Bangladesh delivery and Taka pricing for supplier (CJ) products. Pure functions, unit-tested.
 *
 *   Delivery tiers (customer-facing):
 *     EXPRESS  — courier lines (DHL, FedEx, UPS, TNT, Aramex …) or ≤ 10 days       (shown as 5–7 days by default)
 *     STANDARD — postal / tracked lines                                              (12–45 days)
 *     ECONOMY  — economy, "liquid" / sensitive-goods and other slow lines, or ≥ 20 days minimum (20–60 days)
 *   For each tier the cheapest method wins (ties → faster).
 *
 *   Prices: selling price USD = CJ cost × (1 + markup%); BDT = ceil(USD × rate) (whole Taka).
 *   Delivery fee BDT = ceil(freight USD × rate). Both USD and BDT are stored; customers see BDT.
 */
import type { CjFreightOption } from "@/lib/cj/catalog";
import { cjSellingPrice } from "@/lib/cj/pricing";
import { TIER_INFO, type ShippingTier } from "@/lib/delivery-options";

export const DEFAULT_USD_TO_BDT = 122;
export const MIN_USD_TO_BDT = 50;
export const MAX_USD_TO_BDT = 500;
export const BD_COUNTRY = "BD";

export function isValidExchangeRate(rate: number) {
  return Number.isFinite(rate) && rate >= MIN_USD_TO_BDT && rate <= MAX_USD_TO_BDT && Math.round(rate * 10_000) === rate * 10_000;
}

/** USD → whole Taka, rounded up so a converted price never undercuts the USD cost. */
export function usdToBdt(usd: number, rate: number) {
  if (!Number.isFinite(usd) || usd < 0) throw new Error("USD amount must be zero or more.");
  if (!(rate > 0)) throw new Error("Exchange rate must be above zero.");
  // Work in cents × rate to avoid 0.1 + 0.2 style drift before rounding up.
  return Math.max(0, Math.ceil(Math.round(usd * 100 * rate) / 100 - 1e-9));
}

const EXPRESS_NAME = /\b(?:DHL|Fed\s?Ex|UPS|TNT|Aramex|DPEX|express)\b/i;
const ECONOMY_NAME = /\b(?:liquid|economy|sensitive|ordinary|special\s?line|sea|slow)\b/i;

export function classifyFreightTier(option: Pick<CjFreightOption, "logisticName" | "daysMin" | "daysMax">): ShippingTier {
  const name = option.logisticName;
  if (EXPRESS_NAME.test(name) && !ECONOMY_NAME.test(name)) return "EXPRESS";
  if (ECONOMY_NAME.test(name)) return "ECONOMY";
  if (option.daysMax !== null && option.daysMax <= 10) return "EXPRESS";
  if (option.daysMin !== null && option.daysMin >= 20) return "ECONOMY";
  return "STANDARD";
}

export type PlannedShippingOption = {
  tier: ShippingTier;
  methodName: string;
  costUsd: number;
  costBdt: number;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
  processingDaysMin: number;
  processingDaysMax: number;
  isDefault: boolean;
};

/**
 * One option per tier from CJ's freight quote to Bangladesh. Days fall back to the tier's usual range
 * when CJ gives none. The default is Standard when offered, otherwise the cheapest option.
 */
export function planDeliveryOptions(options: CjFreightOption[], rate: number, processing: { min: number; max: number }): PlannedShippingOption[] {
  const byTier = new Map<ShippingTier, CjFreightOption>();
  for (const option of options) {
    if (!option.logisticName || !Number.isFinite(option.price) || option.price < 0) continue;
    const tier = classifyFreightTier(option);
    const current = byTier.get(tier);
    if (!current || option.price < current.price || (option.price === current.price && (option.daysMax ?? 999) < (current.daysMax ?? 999))) byTier.set(tier, option);
  }
  const planned = (["EXPRESS", "STANDARD", "ECONOMY"] as const).flatMap((tier) => {
    const option = byTier.get(tier);
    if (!option) return [];
    const [defaultMin, defaultMax] = TIER_INFO[tier].defaultDays;
    const daysMin = option.daysMin ?? defaultMin;
    const daysMax = Math.max(option.daysMax ?? defaultMax, daysMin);
    const costUsd = Math.round(option.price * 100) / 100;
    return [{
      tier, methodName: option.logisticName.slice(0, 120), costUsd, costBdt: usdToBdt(costUsd, rate),
      deliveryDaysMin: daysMin, deliveryDaysMax: daysMax,
      processingDaysMin: processing.min, processingDaysMax: Math.max(processing.max, processing.min), isDefault: false
    }];
  });
  const fallback = planned.find((option) => option.tier === "STANDARD") ?? [...planned].sort((a, b) => a.costBdt - b.costBdt)[0];
  if (fallback) fallback.isDefault = true;
  return planned;
}

/** Product + variant prices in USD and BDT. Base = cheapest variant; adjustments keep each variant's difference. */
export function computeBdtPrices(variantCosts: Array<{ vid: string; cost: number }>, markupPercent: number, rate: number) {
  const baseCost = Math.min(...variantCosts.map((variant) => variant.cost));
  const basePriceUsd = cjSellingPrice(baseCost, 0, markupPercent);
  const basePriceBdt = usdToBdt(basePriceUsd, rate);
  return {
    baseCost: Math.round(baseCost * 100) / 100,
    /** Supplier cost in Taka (local cost). */
    baseCostBdt: usdToBdt(baseCost, rate),
    basePriceUsd,
    basePriceBdt,
    variants: new Map(variantCosts.map((variant) => {
      const usd = cjSellingPrice(variant.cost, 0, markupPercent);
      return [variant.vid, { costBdt: usdToBdt(variant.cost, rate), priceUsd: usd, priceBdt: usdToBdt(usd, rate), adjustmentBdt: usdToBdt(usd, rate) - basePriceBdt }];
    }))
  };
}

/**
 * Import preference (higher is better): has a video, cheaper and faster delivery.
 * Used to rank candidates; never blocks an import on its own.
 */
export function importPreferenceScore(input: { hasVideo: boolean; options: Array<Pick<PlannedShippingOption, "costUsd" | "deliveryDaysMax">> }) {
  if (!input.options.length) return 0;
  const cheapest = Math.min(...input.options.map((option) => option.costUsd));
  const fastest = Math.min(...input.options.map((option) => option.deliveryDaysMax));
  const costScore = Math.max(0, 40 - cheapest * 2);        // $0 → 40 points, $20+ → 0
  const speedScore = Math.max(0, 40 - fastest);             // 0 days → 40 points, 40+ days → 0
  return Math.round((input.hasVideo ? 20 : 0) + costScore + speedScore);
}
