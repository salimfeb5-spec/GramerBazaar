import { z } from "zod";

export const vendorAffiliateSettingsSchema = z.object({
  enabled: z.boolean(),
  commissionPercent: z.number().finite().min(0).max(100).refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
    "Use at most two decimal places."
  )
});
