import { z } from "zod";

export const socialSettingsKey = "social_media_settings";

export const socialSettingsSchema = z.object({
  // Master switch. Later phases never publish while this is off.
  enabled: z.boolean(),
  // Daily publish cap applied when an account has no lower limit.
  maxPostsPerDay: z.number().int().min(1).max(25),
  // Changing a price or sale price after approval blocks publishing until re-approved.
  requireReapprovalOnPriceChange: z.literal(true)
}).strict();

export type SocialSettings = z.infer<typeof socialSettingsSchema>;

export const defaultSocialSettings: SocialSettings = { enabled: false, maxPostsPerDay: 5, requireReapprovalOnPriceChange: true };

export function parseSocialSettings(value: string | null | undefined): SocialSettings {
  if (!value) return defaultSocialSettings;
  try {
    return socialSettingsSchema.parse(JSON.parse(value));
  } catch {
    return defaultSocialSettings;
  }
}
