import { z } from "zod";

const campaignSchema = z.object({
  enabled: z.boolean(),
  delayHours: z.number().int().min(1).max(8760)
}).strict();
const immediateCampaignSchema = campaignSchema.extend({
  delayHours: z.number().int().min(0).max(8760)
});

export const marketingSettingsSchema = z.object({
  enabled: z.boolean(),
  maxPerDay: z.number().int().min(1).max(1),
  maxPerWeek: z.number().int().min(1).max(5),
  abandonedCart: z.object({
    enabled: z.boolean(),
    firstHours: z.number().int().min(1).max(8760),
    secondHours: z.number().int().min(2).max(8760),
    thirdHours: z.number().int().min(3).max(8760)
  }).strict().refine((value) => value.secondHours > value.firstHours && value.thirdHours > value.secondHours, {
    message: "Each cart reminder must be later than the previous one."
  }),
  browse: campaignSchema,
  recommendations: campaignSchema,
  backInStock: immediateCampaignSchema,
  priceDrop: immediateCampaignSchema,
  winBack: campaignSchema
}).strict();

export type MarketingSettings = z.infer<typeof marketingSettingsSchema>;
export const marketingSettingsKey = "marketing_automation_settings";

export const defaultMarketingSettings: MarketingSettings = {
  enabled: false,
  maxPerDay: 1,
  maxPerWeek: 5,
  // Reminders 24 hours, 7 days and 14 days after the cart last changed.
  abandonedCart: { enabled: true, firstHours: 24, secondHours: 168, thirdHours: 336 },
  browse: { enabled: true, delayHours: 24 },
  recommendations: { enabled: true, delayHours: 168 },
  backInStock: { enabled: true, delayHours: 0 },
  priceDrop: { enabled: true, delayHours: 0 },
  winBack: { enabled: true, delayHours: 720 }
};

export function parseMarketingSettings(value: string | null): MarketingSettings {
  if (value === null) return defaultMarketingSettings;
  const parsed: unknown = JSON.parse(value);
  // Settings saved before the third reminder existed: move to the 24 h / 7 d / 14 d schedule.
  if (typeof parsed === "object" && parsed !== null && "abandonedCart" in parsed) {
    const cart = (parsed as { abandonedCart: unknown }).abandonedCart;
    if (typeof cart === "object" && cart !== null && !("thirdHours" in cart)) {
      const enabled = "enabled" in cart ? (cart as { enabled: unknown }).enabled : true;
      (parsed as { abandonedCart: unknown }).abandonedCart = { ...defaultMarketingSettings.abandonedCart, enabled };
    }
  }
  return marketingSettingsSchema.parse(parsed);
}
