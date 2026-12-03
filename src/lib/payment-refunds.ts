/**
 * Provider-neutral refund execution for the return and delivery-dispute workflows.
 *
 * The workflows reserve the refund, allocate it across vendor earnings, marketplace commission and
 * affiliate earnings, and settle it exactly the same way for every provider. Only the call that
 * moves money back to the customer differs: Stripe refunds the PaymentIntent, PayPal/Venmo refund
 * the PayPal capture.
 *
 * Refund records keep their existing columns: stripePaymentIntentId holds the provider payment
 * reference (PaymentIntent id or PayPal capture id) and stripeRefundId the provider refund id;
 * refundProvider says which.
 */
import type { PaymentProvider } from "@prisma/client";
import { normalizePayPalRefundStatus, refundPayPalCapture } from "@/lib/paypal";

type RefundableOrder = {
  paymentStatus: string;
  paymentProvider: PaymentProvider | null;
  paymentTransactionId: string | null;
  stripePaymentIntentId: string | null;
};

/** The provider and payment reference a refund must go back through, or null if not refundable online. */
export function refundablePayment(order: RefundableOrder): { provider: PaymentProvider; reference: string } | null {
  if (order.paymentStatus !== "PAID") return null;
  if (order.stripePaymentIntentId) return { provider: "STRIPE", reference: order.stripePaymentIntentId };
  if ((order.paymentProvider === "PAYPAL" || order.paymentProvider === "VENMO") && order.paymentTransactionId) {
    return { provider: order.paymentProvider, reference: order.paymentTransactionId };
  }
  return null;
}

export function refundProviderName(provider: PaymentProvider) {
  return provider === "STRIPE" ? "Stripe" : provider === "VENMO" ? "Venmo (PayPal)" : "PayPal";
}

export type ProviderRefundResult = { id: string; status: string; failureReason: string | null };

/** Issue a PayPal/Venmo refund for a capture. Stripe refunds stay in the workflows' original code. */
export async function createPayPalRefund(input: {
  captureId: string;
  amountCents: number;
  currency: string;
  idempotencyKey: string;
  customId: string;
}): Promise<ProviderRefundResult> {
  const refund = await refundPayPalCapture(input.captureId, input.amountCents, input.currency, input.idempotencyKey, input.customId);
  return { id: refund.id, status: normalizePayPalRefundStatus(refund.status), failureReason: refund.status_details?.reason ?? null };
}

