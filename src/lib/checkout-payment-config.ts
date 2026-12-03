/**
 * Which customer payment methods are offered at checkout. There are no "coming soon" or per-method
 * feature flags: a method is shown as soon as its provider is configured.
 *
 *   STRIPE            STRIPE_SECRET_KEY is set
 *   PAYPAL / VENMO /  NEXT_PUBLIC_PAYPAL_CLIENT_ID (or PAYPAL_CLIENT_ID) and PAYPAL_CLIENT_SECRET are set.
 *   PAYLATER          Venmo / Pay Later buttons still appear only where PayPal says the buyer is
 *                     eligible; otherwise checkout explains why.
 *   CASH_ON_DELIVERY  on for the Bangladesh market unless CASH_ON_DELIVERY_ENABLED=false; elsewhere
 *                     only when CASH_ON_DELIVERY_ENABLED=true
 *
 * On top of these global switches, PayPal / Venmo / Pay Later are offered only when every vendor in
 * the cart has a verified PayPal account (see vendor-payment-capability.ts).
 */
import { isPayPalConfigured } from "@/lib/paypal";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/payment-methods";
import { MARKET_COUNTRY } from "@/lib/market";

function isCashOnDeliveryEnabled() {
  const setting = process.env.CASH_ON_DELIVERY_ENABLED?.trim().toLowerCase();
  if (setting === "true") return true;
  if (setting === "false") return false;
  return MARKET_COUNTRY === "BD";
}

export function isStripeConfigured() {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

export function isPaymentMethodEnabled(method: PaymentMethod) {
  switch (method) {
    case "STRIPE": return isStripeConfigured();
    case "PAYPAL":
    case "VENMO":
    case "PAYLATER": return isPayPalConfigured();
    case "CASH_ON_DELIVERY": return isCashOnDeliveryEnabled();
  }
}

export function enabledPaymentMethods(): PaymentMethod[] {
  return PAYMENT_METHODS.filter(isPaymentMethodEnabled);
}
