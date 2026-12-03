/**
 * Stripe webhook configuration expected by src/app/api/stripe/webhook/route.ts.
 * Shown on /admin/payments-health and checked against the Stripe API.
 */
import { getSiteUrl } from "@/lib/site-url";

export const STRIPE_WEBHOOK_PATH = "/api/stripe/webhook";

/** Destination "Your account" events → secret in STRIPE_WEBHOOK_SECRET. */
export const STRIPE_ACCOUNT_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
  "refund.created",
  "refund.updated",
  "transfer.created",
  "transfer.updated",
  "transfer.reversed"
] as const;

/** Destination "Connected accounts" events (optional) → secret in STRIPE_CONNECT_WEBHOOK_SECRET. */
export const STRIPE_CONNECT_EVENTS = [
  "account.updated",
  "account.external_account.created",
  "account.external_account.updated",
  "account.external_account.deleted",
  "payout.created",
  "payout.updated",
  "payout.paid",
  "payout.failed",
  "payout.canceled"
] as const;

/** Events that must arrive for card orders to be marked paid. */
export const STRIPE_CRITICAL_EVENTS = ["checkout.session.completed", "checkout.session.expired"] as const;

export function getStripeWebhookSetup() {
  const site = getSiteUrl();
  return {
    url: site ? new URL(STRIPE_WEBHOOK_PATH, site).toString() : null,
    accountEvents: STRIPE_ACCOUNT_EVENTS,
    connectEvents: STRIPE_CONNECT_EVENTS,
    secretVar: "STRIPE_WEBHOOK_SECRET",
    connectSecretVar: "STRIPE_CONNECT_WEBHOOK_SECRET",
    dashboardUrl: "https://dashboard.stripe.com/workbench/webhooks"
  } as const;
}

/** Normalize a URL for comparison (host case, trailing slash). */
export function sameWebhookUrl(a: string, b: string) {
  try {
    const left = new URL(a);
    const right = new URL(b);
    return left.protocol === right.protocol && left.host.toLowerCase() === right.host.toLowerCase()
      && left.pathname.replace(/\/+$/, "") === right.pathname.replace(/\/+$/, "") && left.search === right.search;
  } catch {
    return false;
  }
}
