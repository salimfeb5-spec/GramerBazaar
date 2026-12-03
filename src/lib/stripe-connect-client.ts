/** Browser helpers shared by the Stripe Connect buttons (Earnings page, join success page, dashboard). */

const STRIPE_HOSTS = new Set(["connect.stripe.com", "dashboard.stripe.com"]);

/** The Stripe onboarding / dashboard URL from the API response, only if it is a real https Stripe URL. */
export function stripeRedirectUrl(body: unknown) {
  if (typeof body !== "object" || body === null || !("url" in body) || typeof body.url !== "string") return null;
  try {
    const url = new URL(body.url);
    return url.protocol === "https:" && STRIPE_HOSTS.has(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Open Stripe in the top-level window. Stripe refuses to load inside frames, so when this page is
 * embedded (preview pane, iframe) navigate the top window; if that is blocked, open a new tab.
 */
export function openStripe(url: string) {
  try {
    if (window.top && window.top !== window.self) {
      window.top.location.href = url;
      return;
    }
  } catch {
    // Cross-origin parent: cannot navigate it, fall through to a new tab.
    window.open(url, "_blank", "noopener");
    return;
  }
  window.location.href = url;
}

/** Error text from /api/vendor/stripe-account, with the step / Stripe code / request id for support. */
export function stripeResponseError(body: unknown) {
  if (typeof body !== "object" || body === null || !("error" in body)) return "We could not update your Stripe payment details.";
  const record = body as Record<string, unknown>;
  const reference = [record.stage && `step: ${String(record.stage)}`, record.stripeCode && `code: ${String(record.stripeCode)}`, record.stripeRequestId && `ref: ${String(record.stripeRequestId)}`].filter(Boolean).join(", ");
  return reference ? `${String(record.error)} (${reference})` : String(record.error);
}

/** True when the API asks for the payout-area email code on this device first. */
export function needsPayoutCode(body: unknown) {
  return typeof body === "object" && body !== null && "code" in body && body.code === "PAYOUT_OTP_REQUIRED";
}
