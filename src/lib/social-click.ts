import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { maximumAffiliateWindowDays } from "@/lib/affiliate-click";

// Separate from the affiliate cookie on purpose: social clicks (house or affiliate-linked) never touch affiliate attribution state.
export const socialClickCookie = "gramerbazaar-social-click";

const clickSchema = z.object({
  linkId: z.string().min(1).max(128),
  postId: z.string().min(1).max(128),
  clickId: z.string().uuid(),
  clickedAt: z.number().int().safe().nonnegative(),
  expiresAt: z.number().int().safe().nonnegative()
}).strict();
export type SocialClick = z.infer<typeof clickSchema>;

const sign = (payload: string, secret: string) => createHmac("sha256", secret).update(`social-click:${payload}`).digest("base64url");

export function signSocialClick(click: SocialClick, secret: string) {
  const parsed = clickSchema.parse(click);
  if (!secret) throw new Error("An authentication secret is required for social attribution.");
  if (parsed.expiresAt <= parsed.clickedAt || parsed.expiresAt - parsed.clickedAt > maximumAffiliateWindowDays * 86400000) throw new Error("Invalid social attribution period.");
  const payload = Buffer.from(JSON.stringify(parsed)).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

export function readSocialClick(value: string | undefined, secret: string, now = Date.now()): SocialClick | null {
  if (!value) return null;
  if (!secret) throw new Error("An authentication secret is required for social attribution.");
  if (value.length > 1024) return null;
  const parts = value.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
  const expected = Buffer.from(sign(parts[0], secret), "base64url");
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
