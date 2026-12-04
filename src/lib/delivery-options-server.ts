// Server-side mapping of ProductShippingOption rows to the customer-facing DeliveryOptionView.
// The internal method name only ever becomes a known carrier brand (or nothing).
import { publicCarrierLabel, TIER_INFO, type DeliveryOptionView, type ShippingTier } from "@/lib/delivery-options";

export const deliveryOptionSelect = {
  tier: true, methodName: true, costBdt: true, isDefault: true,
  deliveryDaysMin: true, deliveryDaysMax: true, processingDaysMin: true, processingDaysMax: true
} as const;

type Row = {
  tier: ShippingTier;
  methodName: string;
  costBdt: { toString(): string } | number;
  isDefault: boolean;
  deliveryDaysMin: number | null;
  deliveryDaysMax: number | null;
  processingDaysMin: number | null;
  processingDaysMax: number | null;
};

const ORDER: Record<ShippingTier, number> = { EXPRESS: 0, STANDARD: 1, ECONOMY: 2 };

export function deliveryOptionViews(rows: Row[]): DeliveryOptionView[] {
  return rows
    .map((row) => {
      const [defaultMin, defaultMax] = TIER_INFO[row.tier].defaultDays;
      const deliveryDaysMin = row.deliveryDaysMin ?? defaultMin;
      return {
        tier: row.tier,
        feeBdt: Math.round(Number(row.costBdt.toString())),
        deliveryDaysMin,
        deliveryDaysMax: Math.max(row.deliveryDaysMax ?? defaultMax, deliveryDaysMin),
        processingDaysMin: row.processingDaysMin ?? 1,
        processingDaysMax: Math.max(row.processingDaysMax ?? 3, row.processingDaysMin ?? 1),
        carrier: publicCarrierLabel(row.methodName),
        isDefault: row.isDefault
      };
    })
    .filter((option) => Number.isFinite(option.feeBdt) && option.feeBdt >= 0)
    .sort((a, b) => ORDER[a.tier] - ORDER[b.tier]);
}
