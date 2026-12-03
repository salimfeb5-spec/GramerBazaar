import { createHmac, randomBytes } from "node:crypto";
import { siteUrl } from "@/lib/seo";

export const socialLinkCodePattern = /^[A-Za-z0-9_-]{22}$/;
export const newSocialLinkCode = () => randomBytes(16).toString("base64url");
export const socialLinkUrl = (code: string) => `${siteUrl()}/m/${code}`;

// Link-preview crawlers (Meta, etc.) fetch the URL when a post is published; they must not count as visitors or set cookies.
const botPattern = /bot|crawler|spider|facebookexternalhit|facebookcatalog|meta-externalagent|meta-externalfetcher|whatsapp|preview|curl|wget|python-requests|headless|slurp/i;
export const isBotUserAgent = (userAgent: string | null) => !userAgent || botPattern.test(userAgent);

export function visitorHash(secret: string, ip: string | null, userAgent: string | null, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  return createHmac("sha256", secret).update(`social-visitor:${day}:${ip ?? ""}:${userAgent ?? ""}`).digest("base64url").slice(0, 32);
}

export function trackedPath(path: string, utm: { utmSource: string; utmMedium: string; utmCampaign: string }) {
  const url = new URL(path, "https://placeholder.invalid");
  url.searchParams.set("utm_source", utm.utmSource);
  url.searchParams.set("utm_medium", utm.utmMedium);
  url.searchParams.set("utm_campaign", utm.utmCampaign);
  return `${url.pathname}${url.search}`;
}

export const platformUtm = (platform: "FACEBOOK_PAGE" | "INSTAGRAM" | "X") => ({ utmSource: platform === "FACEBOOK_PAGE" ? "facebook" : platform === "X" ? "x" : "instagram", utmMedium: "social" });
