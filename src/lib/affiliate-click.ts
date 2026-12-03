import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const affiliateClickCookie = "gramerbazaar-affiliate-click";
export const defaultAffiliateWindowDays = 30;
export const maximumAffiliateWindowDays = 90;

const clickSchema = z.object({
  affiliateId: z.string().min(1).max(128),
  linkId: z.string().min(1).max(128),
  clickId: z.string().uuid().optional(),
  clickedAt: z.number().int().safe().nonnegative(),
  expiresAt: z.number().int().safe().nonnegative()
}).strict();
export type AffiliateClick = z.infer<typeof clickSchema>;

export function signAffiliateClick(click: AffiliateClick, secret: string) {
  const parsed = clickSchema.parse(click);
  if (!secret) throw new Error("An authentication secret is required for affiliate attribution.");
  if (parsed.expiresAt <= parsed.clickedAt || parsed.expiresAt - parsed.clickedAt > maximumAffiliateWindowDays * 86400000) {
    throw new Error("Invalid affiliate attribution period.");
  }
  const payload = Buffer.from(JSON.stringify(parsed)).toString("base64url");
  const signature = createHmac("sha256", secret).update(`affiliate-click:${payload}`).digest("base64url");
  return `${payload}.${signature}`;
}

export function readAffiliateClick(value: string | undefined, secret: string, now = Date.now()): AffiliateClick | null {
  if (!value) return null;
  if (!secret) throw new Error("An authentication secret is required for affiliate attribution.");
  if (value.length > 1024) return null;
  const parts = value.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
  const expected = createHmac("sha256", secret).update(`affiliate-click:${parts[0]}`).digest();
  const supplied = Buffer.from(parts[1], "base64url");
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const result = clickSchema.safeParse(decoded);
  if (!result.success) return null;
  const click = result.data;
  if (click.clickedAt > now || click.expiresAt <= now || click.expiresAt <= click.clickedAt ||
      click.expiresAt - click.clickedAt > maximumAffiliateWindowDays * 86400000) return null;
  return click;
}

export function parseAffiliateWindowDays(value: string | null) {
  if (value === null) return defaultAffiliateWindowDays;
  if (!/^(?:[1-9]|[1-8][0-9]|90)$/.test(value)) throw new Error("Affiliate attribution window must be a whole number from 1 to 90 days.");
  return Number(value);
}
