/**
 * How an order is paid (Order.paymentMethod — what the customer chose at checkout),
 * who confirmed it (Order.paymentProvider) and where the payment stands (Order.paymentStatus).
 *
 * CASH_ON_DELIVERY is a payment METHOD, not a payment status: those orders stay PENDING until
 * the cash is collected. STRIPE, PAYPAL and VENMO orders become PAID only after the provider
 * confirms the payment server-side (Stripe webhook / PayPal capture + webhook).
 */
import type { PaymentProvider, PaymentStatus } from "@prisma/client";

export const PAYMENT_METHODS = ["STRIPE", "PAYPAL", "VENMO", "PAYLATER", "CASH_ON_DELIVERY"] as const;

/** Methods paid through the PayPal JS SDK (PayPal wallet, Venmo, PayPal Pay Later). */
export const PAYPAL_CHECKOUT_METHODS = ["PAYPAL", "VENMO", "PAYLATER"] as const;
export type PayPalCheckoutMethod = (typeof PAYPAL_CHECKOUT_METHODS)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const paymentMethodLabels: Record<PaymentMethod, string> = {
  STRIPE: "Credit / debit card (Stripe)",
  PAYPAL: "PayPal",
  VENMO: "Venmo",
  PAYLATER: "PayPal Pay Later",
  CASH_ON_DELIVERY: "Cash on delivery"
};

const providerNames: Record<PaymentProvider, string> = { STRIPE: "Stripe", PAYPAL: "PayPal", VENMO: "Venmo" };

export function isCashOnDelivery(paymentMethod: string | null | undefined) {
  return paymentMethod === "CASH_ON_DELIVERY";
}

export function isPayPalMethod(paymentMethod: string | null | undefined): paymentMethod is PayPalCheckoutMethod {
  return paymentMethod === "PAYPAL" || paymentMethod === "VENMO" || paymentMethod === "PAYLATER";
}

export function paymentMethodLabel(paymentMethod: string | null | undefined) {
  return paymentMethod && paymentMethod in paymentMethodLabels
    ? paymentMethodLabels[paymentMethod as PaymentMethod]
    : (paymentMethod ?? "Unknown").replaceAll("_", " ");
}

export function paymentProviderName(provider: PaymentProvider | null | undefined) {
  return provider ? providerNames[provider] : null;
}

type PaymentSummary = { paymentStatus: PaymentStatus; paymentMethod: string | null; paymentProvider?: PaymentProvider | null };

/** Human wording, e.g. "Paid by PayPal", "Cash on delivery (due at delivery)". */
export function paymentStatusLabel(order: PaymentSummary) {
  if (isCashOnDelivery(order.paymentMethod) && order.paymentStatus === "PENDING") return "Cash on delivery (due at delivery)";
  const provider = paymentProviderName(order.paymentProvider)
    ?? (order.paymentMethod === "STRIPE" ? "Stripe" : order.paymentMethod === "PAYPAL" || order.paymentMethod === "PAYLATER" ? "PayPal" : order.paymentMethod === "VENMO" ? "Venmo" : null);
  const payLater = order.paymentMethod === "PAYLATER" ? " (Pay Later)" : "";
  switch (order.paymentStatus) {
    case "PENDING": return provider ? `Awaiting ${provider} confirmation` : "Payment pending";
    case "PAID": return isCashOnDelivery(order.paymentMethod) ? "Paid (cash on delivery)" : provider ? `Paid by ${provider}${payLater}` : "Paid";
    case "FAILED": return provider ? `${provider} payment failed` : "Payment failed";
    case "REFUNDED": return provider ? `Refunded (${provider})` : "Refunded";
  }
}

/** Provider transaction id for display: PayPal/Venmo capture id or Stripe PaymentIntent id. */
export function paymentTransactionReference(order: { paymentTransactionId?: string | null; stripePaymentIntentId?: string | null }) {
  return order.paymentTransactionId ?? order.stripePaymentIntentId ?? null;
}
