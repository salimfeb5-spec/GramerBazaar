/**
 * Brings PayPal/Venmo refunds issued by the return and delivery-dispute workflows to their final
 * state. Mirrors the Stripe webhook's refund.updated handling. Used by the PayPal webhook
 * (PAYMENT.CAPTURE.REFUNDED) and by the cron job for refunds still pending.
 */
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { getPayPalRefund, normalizePayPalRefundStatus } from "@/lib/paypal";
import { failReturnRefund, settleSuccessfulReturnRefund } from "@/lib/return-workflow";
import { failDeliveryDisputeRefund, settleDeliveryDisputeRefund } from "@/lib/delivery-dispute-workflow";

const OPEN_STATUSES = ["requested", "pending", "processing", "requires_action"];

/** Returns true when the PayPal refund belongs to a workflow refund record (and was applied). */
export async function syncPayPalWorkflowRefund(paypalRefundId: string) {
  const [returnRefund, disputeRefund] = await Promise.all([
    prisma.stripeRefundRecord.findFirst({ where: { stripeRefundId: paypalRefundId, refundProvider: { not: "STRIPE" } }, select: { id: true, status: true } }),
    prisma.deliveryDisputeRefund.findFirst({ where: { stripeRefundId: paypalRefundId, refundProvider: { not: "STRIPE" } }, select: { id: true, status: true, disputeId: true } })
  ]);
  if (!returnRefund && !disputeRefund) return false;
  const refund = await getPayPalRefund(paypalRefundId);
  const status = normalizePayPalRefundStatus(refund.status);
  const reason = refund.status_details?.reason ?? "PayPal declined the refund.";

  if (returnRefund) {
    if (status === "succeeded") {
      await prisma.stripeRefundRecord.update({ where: { id: returnRefund.id }, data: { status: "succeeded", failureReason: null } });
      await settleSuccessfulReturnRefund(returnRefund.id, getStripe());
    } else if ((status === "failed" || status === "canceled") && OPEN_STATUSES.includes(returnRefund.status)) {
      await failReturnRefund(returnRefund.id, reason);
    }
  }
  if (disputeRefund) {
    if (status === "succeeded") {
      await prisma.deliveryDisputeRefund.update({ where: { id: disputeRefund.id }, data: { status: "succeeded", failureReason: null } });
      await settleDeliveryDisputeRefund(disputeRefund.id, getStripe());
    } else if ((status === "failed" || status === "canceled") && OPEN_STATUSES.includes(disputeRefund.status)) {
      await failDeliveryDisputeRefund(disputeRefund.id, disputeRefund.disputeId, reason);
    }
  }
  return true;
}

/** Cron backstop for PayPal/Venmo workflow refunds still pending. */
export async function reconcilePendingPayPalRefunds() {
  const [returnRefunds, disputeRefunds] = await Promise.all([
    prisma.stripeRefundRecord.findMany({ where: { refundProvider: { not: "STRIPE" }, status: { in: ["pending", "processing"] }, stripeRefundId: { not: null } }, select: { stripeRefundId: true }, take: 100 }),
    prisma.deliveryDisputeRefund.findMany({ where: { refundProvider: { not: "STRIPE" }, status: { in: ["pending", "processing"] }, stripeRefundId: { not: null } }, select: { stripeRefundId: true }, take: 100 })
  ]);
  let synced = 0;
  let errors = 0;
  for (const { stripeRefundId } of [...returnRefunds, ...disputeRefunds]) {
    if (!stripeRefundId) continue;
    try {
      if (await syncPayPalWorkflowRefund(stripeRefundId)) synced++;
    } catch (error) {
      errors++;
      console.error("PayPal refund reconciliation failed.", { refundId: stripeRefundId, error });
    }
  }
  return { checked: returnRefunds.length + disputeRefunds.length, synced, errors };
}
