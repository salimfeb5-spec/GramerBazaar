/**
 * PayPal / Venmo checkout state machine.
 *
 *   /api/checkout (PAYPAL|VENMO)  → Order PENDING + stock reserved + PayPal order created (custom_id = Order.id)
 *   buyer approves in PayPal/Venmo
 *   /api/paypal/capture-order     → server captures and verifies → Order PAID
 *   /api/paypal/webhook           → signature-verified backstop (approved/completed/denied/refunded)
 *   cron reconciliation           → abandoned orders are captured, or cancelled and restocked
 *
 * The browser never marks anything paid: every transition re-reads the PayPal order from the API
 * and checks status, custom_id, amount and currency against the database.
 */
import { prisma } from "@/lib/prisma";
import { notifyAdmins } from "@/lib/return-workflow";
import {
  capturePayPalOrder,
  getPayPalOrder,
  isPayPalConfigured,
  PayPalApiError,
  payPalValueToCents,
  paymentSourceProvider,
  type PayPalOrder
} from "@/lib/paypal";
import { cancelUnpaidOrder, completeExternalPaidOrder, PaymentVerificationError } from "@/lib/order-payment-completion";
import { isPayPalMethod, PAYPAL_CHECKOUT_METHODS, type PayPalCheckoutMethod } from "@/lib/payment-methods";

export type PayPalSettlement =
  | { state: "PAID"; orderId: string; provider: "PAYPAL" | "VENMO" }
  | { state: "PENDING"; orderId: string; reason: string }
  | { state: "FAILED"; orderId: string; reason: string }
  | { state: "CANCELLED"; orderId: string };

const DECLINED_CAPTURE_STATUSES = new Set(["DECLINED", "FAILED"]);

/** Apply a PayPal order (as returned by the API) to our order. */
export async function settlePayPalOrder(orderId: string, paypalOrder: PayPalOrder, chosenMethod: PayPalCheckoutMethod): Promise<PayPalSettlement> {
  const unit = paypalOrder.purchase_units?.[0];
  if (!unit || unit.custom_id !== orderId) {
    throw new PaymentVerificationError(`PayPal order ${paypalOrder.id} does not reference order ${orderId}.`);
  }
  const capture = unit.payments?.captures?.[0];
  if (paypalOrder.status === "COMPLETED" && capture?.status === "COMPLETED") {
    const amountCents = capture.amount ? payPalValueToCents(capture.amount.value) : null;
    if (amountCents === null || !capture.amount) throw new PaymentVerificationError(`PayPal capture ${capture.id} has no valid amount.`);
    // Pay Later is a PayPal funding source: the provider is PayPal.
    const provider = paymentSourceProvider(paypalOrder) ?? (chosenMethod === "VENMO" ? "VENMO" : "PAYPAL");
    await completeExternalPaidOrder({
      orderId,
      provider,
      transactionId: capture.id,
      paypalOrderId: paypalOrder.id,
      amountCents,
      currency: capture.amount.currency_code
    });
    return { state: "PAID", orderId, provider };
  }
  if (capture && DECLINED_CAPTURE_STATUSES.has(capture.status)) {
    await cancelUnpaidOrder(orderId, {
      paymentFailed: true,
      customerMessage: "Your PayPal/Venmo payment was declined. Your items are available again; please try another payment method."
    });
    return { state: "FAILED", orderId, reason: `Capture ${capture.status.toLowerCase()}${capture.status_details?.reason ? `: ${capture.status_details.reason}` : ""}` };
  }
  if (capture?.status === "PENDING") {
    // e.g. PayPal risk review / eCheck. The webhook PAYMENT.CAPTURE.COMPLETED finishes the order.
    return { state: "PENDING", orderId, reason: capture.status_details?.reason ?? "PayPal is reviewing the payment." };
  }
  if (paypalOrder.status === "VOIDED") {
    await cancelUnpaidOrder(orderId, { customerMessage: "Your PayPal checkout was voided. Your items are available again." });
    return { state: "CANCELLED", orderId };
  }
  return { state: "PENDING", orderId, reason: `PayPal order status ${paypalOrder.status}.` };
}

async function loadPayPalOrderRecord(orderId: string) {
  return prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, userId: true, orderNumber: true, status: true, paymentStatus: true, paymentMethod: true, paypalOrderId: true }
  });
}

/**
 * Capture (if approved) and settle. Used by the capture endpoint, the APPROVED webhook and the cron.
 * Never captures for an order that is no longer PENDING.
 */
export async function captureAndSettle(orderId: string, paypalOrderId: string): Promise<PayPalSettlement> {
  const order = await loadPayPalOrderRecord(orderId);
  if (!order || order.paypalOrderId !== paypalOrderId) throw new PaymentVerificationError("This PayPal payment does not match the order.");
  if (!isPayPalMethod(order.paymentMethod)) throw new PaymentVerificationError("This order is not a PayPal or Venmo order.");
  if (order.paymentStatus === "PAID") return { state: "PAID", orderId, provider: order.paymentMethod === "VENMO" ? "VENMO" : "PAYPAL" };

  let paypalOrder = await getPayPalOrder(paypalOrderId);
  if (paypalOrder.status === "APPROVED") {
    if (order.status !== "PENDING" || order.paymentStatus !== "PENDING") {
      // Order was cancelled (stock released). Do not take the buyer's money.
      return { state: "CANCELLED", orderId };
    }
    try {
      paypalOrder = await capturePayPalOrder(paypalOrderId);
    } catch (error) {
      if (error instanceof PayPalApiError && error.issue === "INSTRUMENT_DECLINED") {
        return { state: "FAILED", orderId, reason: "INSTRUMENT_DECLINED" };
      }
      throw error;
    }
  }
  return settlePayPalOrder(orderId, paypalOrder, order.paymentMethod);
}

/** Buyer closed or cancelled the PayPal/Venmo window. Cancels only if PayPal shows no payment. */
export async function cancelPayPalCheckout(orderId: string, paypalOrderId: string): Promise<PayPalSettlement> {
  const order = await loadPayPalOrderRecord(orderId);
  if (!order || order.paypalOrderId !== paypalOrderId) throw new PaymentVerificationError("This PayPal payment does not match the order.");
  if (!isPayPalMethod(order.paymentMethod)) throw new PaymentVerificationError("This order is not a PayPal or Venmo order.");
  if (order.paymentStatus === "PAID") return { state: "PAID", orderId, provider: order.paymentMethod === "VENMO" ? "VENMO" : "PAYPAL" };
  const paypalOrder = await getPayPalOrder(paypalOrderId);
  if (paypalOrder.status === "APPROVED" || paypalOrder.status === "COMPLETED") {
    return captureAndSettle(orderId, paypalOrderId);
  }
  await cancelUnpaidOrder(orderId, { customerMessage: `PayPal checkout for order ${order.orderNumber} was not completed. Your items are available again.` });
  return { state: "CANCELLED", orderId };
}

/** Orders left PENDING longer than this are reconciled against PayPal by the cron job. */
const ABANDONED_AFTER_MS = 3 * 60 * 60 * 1000;

export async function reconcileAbandonedPayPalOrders(now = new Date()) {
  if (!isPayPalConfigured()) return { skipped: true as const };
  const stale = await prisma.order.findMany({
    where: {
      paymentMethod: { in: [...PAYPAL_CHECKOUT_METHODS] },
      status: "PENDING",
      paymentStatus: "PENDING",
      createdAt: { lte: new Date(now.getTime() - ABANDONED_AFTER_MS) }
    },
    select: { id: true, orderNumber: true, paypalOrderId: true },
    take: 100
  });
  const result = { checked: stale.length, paid: 0, cancelled: 0, pending: 0, errors: 0 };
  for (const order of stale) {
    try {
      if (!order.paypalOrderId) {
        // PayPal order creation never succeeded; nothing can have been paid.
        if (await cancelUnpaidOrder(order.id)) result.cancelled++;
        continue;
      }
      const paypalOrder = await getPayPalOrder(order.paypalOrderId);
      if (paypalOrder.status === "APPROVED" || paypalOrder.status === "COMPLETED") {
        const settled = await captureAndSettle(order.id, order.paypalOrderId);
        if (settled.state === "PAID") result.paid++;
        else if (settled.state === "PENDING") result.pending++;
        else result.cancelled++;
        continue;
      }
      await cancelUnpaidOrder(order.id, { customerMessage: `PayPal checkout for order ${order.orderNumber} was not completed. Your items are available again.` });
      result.cancelled++;
    } catch (error) {
      if (error instanceof PayPalApiError && error.status === 404) {
        // PayPal purges unapproved orders; no payment exists.
        if (await cancelUnpaidOrder(order.id)) result.cancelled++;
        continue;
      }
      result.errors++;
      console.error(`PayPal reconciliation failed for order ${order.orderNumber}.`, error);
      await notifyAdmins("PayPal reconciliation failed", `Order ${order.orderNumber} could not be reconciled with PayPal: ${error instanceof Error ? error.message.slice(0, 400) : "Unknown error."}`);
    }
  }
  return result;
}
