/**
 * Browser side of first-party analytics + cookie consent.
 * Consent cookie "mub_consent": "a1m0" style flags (a = analytics, m = marketing / notifications).
 * Analytics runs unless the visitor declines (or the browser sends Global Privacy Control / DNT);
 * marketing features (push prompts) only after an explicit "Accept".
 */
export const CONSENT_COOKIE = "mub_consent";
export const VISITOR_COOKIE = "mub_vid";
const LEGACY_VISITOR_KEY = "gramerbazaar-analytics-id";
const LEGACY_CONSENT_KEY = "gramerbazaar-analytics-consent";
export const CONSENT_CHANGED_EVENT = "gramerbazaar:consent-changed";

export type Consent = { decided: boolean; analytics: boolean; marketing: boolean };

function readCookie(name: string) {
  if (typeof document === "undefined") return null;
  const match = document.cookie.split("; ").find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

function writeCookie(name: string, value: string, days: number) {
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${days * 86400}; SameSite=Lax${secure}`;
}

function privacySignal() {
  if (typeof navigator === "undefined") return false;
  const gpc = (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
  return gpc || navigator.doNotTrack === "1";
}

export function readConsent(): Consent {
  const value = readCookie(CONSENT_COOKIE);
  if (value && /^a[01]m[01]$/.test(value)) return { decided: true, analytics: value[1] === "1", marketing: value[3] === "1" };
  try {
    const legacy = localStorage.getItem(LEGACY_CONSENT_KEY);
    if (legacy === "yes" || legacy === "no") return { decided: true, analytics: legacy === "yes", marketing: false };
  } catch {
    // storage blocked
  }
  return { decided: false, analytics: !privacySignal(), marketing: false };
}

export function saveConsent(analytics: boolean, marketing: boolean) {
  writeCookie(CONSENT_COOKIE, `a${analytics ? 1 : 0}m${marketing ? 1 : 0}`, 365);
  if (!analytics) {
    writeCookie(VISITOR_COOKIE, "", 0);
    try { localStorage.removeItem(LEGACY_VISITOR_KEY); } catch { /* ignore */ }
  }
  window.dispatchEvent(new Event(CONSENT_CHANGED_EVENT));
}

export function analyticsAllowed() {
  return readConsent().analytics && !privacySignal();
}

/** Browser id (cookie, 1 year). Reuses the id from the older localStorage tracker if present. */
export function visitorId(): string | null {
  if (!analyticsAllowed()) return null;
  let id = readCookie(VISITOR_COOKIE);
  if (!id) {
    try { id = localStorage.getItem(LEGACY_VISITOR_KEY); } catch { id = null; }
    id ??= crypto.randomUUID();
  }
  writeCookie(VISITOR_COOKIE, id, 365);
  return id;
}

type Extra = { productId?: string; landing?: boolean };

/** Send one event. Never throws; analytics must not affect shopping. */
export function trackEvent(type: "PAGE_VIEW" | "PRODUCT_VIEW" | "ADD_TO_CART" | "CHECKOUT_STARTED", extra: Extra = {}) {
  const id = visitorId();
  if (!id) return Promise.resolve(null);
  const params = new URLSearchParams(location.search);
  const body: Record<string, unknown> = { visitorId: id, type, path: location.pathname.slice(0, 300) };
  if (extra.productId) body.productId = extra.productId;
  if (extra.landing) {
    if (document.referrer) body.referrer = document.referrer.slice(0, 500);
    for (const [param, key] of [["utm_source", "utmSource"], ["utm_medium", "utmMedium"], ["utm_campaign", "utmCampaign"]] as const) {
      const value = params.get(param);
      if (value) body[key] = value.slice(0, key === "utmCampaign" ? 120 : 80);
    }
    if (!body.utmSource && params.get("src")) body.utmSource = params.get("src")?.slice(0, 80);
    if (params.has("fbclid")) body.fbclid = true;
    if (params.has("gclid")) body.gclid = true;
    if (params.has("ttclid")) body.ttclid = true;
  }
  return fetch("/api/analytics/event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true })
    .then((response) => response.ok ? response.json() as Promise<{ returning?: boolean }> : null)
    .catch(() => null);
}
