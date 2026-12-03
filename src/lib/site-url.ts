/**
 * Public base URL of the marketplace, used for Stripe success/cancel URLs and Stripe Connect links.
 *
 * Order: NEXTAUTH_URL → AUTH_URL → Vercel production domain → Vercel deployment URL.
 * Vercel sets VERCEL_PROJECT_PRODUCTION_URL / VERCEL_URL automatically, so checkout keeps working
 * even when NEXTAUTH_URL is not configured (Auth.js v5 does not require it on Vercel).
 */
function normalize(value: string | undefined) {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function getSiteUrl() {
  return normalize(process.env.NEXTAUTH_URL)
    ?? normalize(process.env.AUTH_URL)
    ?? normalize(process.env.VERCEL_PROJECT_PRODUCTION_URL)
    ?? normalize(process.env.VERCEL_URL);
}

/** Origins a same-site browser request may come from: the configured site plus its www / apex twin. */
export function configuredSiteOrigins() {
  const origins = new Set<string>();
  for (const value of [process.env.NEXTAUTH_URL, process.env.AUTH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]) {
    const origin = normalize(value);
    if (!origin) continue;
    origins.add(origin);
    const url = new URL(origin);
    url.hostname = url.hostname.startsWith("www.") ? url.hostname.slice(4) : `www.${url.hostname}`;
    origins.add(url.origin);
  }
  return origins;
}
