import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getPayPalPayoutItem, getPayPalRefund, paypalWebhookEventSchema, payPalValueToCents, verifyPayPalWebhook, type PayPalWebhookEvent } from "@/lib/paypal";
import { captureAndSettle } from "@/lib/paypal-checkout";
import { PaymentVerificationError } from "@/lib/order-payment-completion";
import { recordCaptureMoneyBack, syncPayPalDispute } from "@/lib/paypal-disputes";
import { notifyAdmins } from "@/lib/return-workflow";
import { syncPayPalWorkflowRefund } from "@/lib/paypal-refund-sync";
import { applyPayPalPayoutItem } from "@/lib/order-payout-workflow";

/**
 * PayPal webhook (PayPal + Venmo). Register in the PayPal developer dashboard for:
 *   CHECKOUT.ORDER.APPROVED, CHECKOUT.ORDER.COMPLETED,
 *   PAYMENT.CAPTURE.COMPLETED, PAYMENT.CAPTURE.PENDING, PAYMENT.CAPTURE.DENIED, PAYMENT.CAPTURE.DECLINED,
 *   PAYMENT.CAPTURE.REFUNDED, PAYMENT.CAPTURE.REVERSED,
 *   CUSTOMER.DISPUTE.CREATED, CUSTOMER.DISPUTE.UPDATED, CUSTOMER.DISPUTE.RESOLVED,
 *   PAYMENT.PAYOUTS-ITEM.SUCCEEDED, .FAILED, .BLOCKED, .CANCELED, .DENIED, .HELD, .REFUNDED, .RETURNED, .UNCLAIMED
 *
 * Every delivery is signature-verified with PayPal, and the event body is never trusted for state:
 * the PayPal order is re-fetched from the API before anything changes.
 */

async function orderForPayPalOrderId(paypalOrderId: string) {
  return prisma.order.findUnique({ where: { paypalOrderId }, select: { id: true, orderNumber: true } });
}

async function settleFromPayPalOrderId(paypalOrderId: string | undefined) {
  if (!paypalOrderId) throw new Error("PayPal event has no order reference.");
  const order = await orderForPayPalOrderId(paypalOrderId);
  if (!order) {
    // Not a GramerBazaar checkout (e.g. another integration on the same PayPal account).
    console.warn("PayPal webhook references an unknown PayPal order.", { paypalOrderId });
    return;
  }
  try {
    await captureAndSettle(order.id, paypalOrderId);
  } catch (error) {
    if (error instanceof PaymentVerificationError) {
      await notifyAdmins("PayPal payment needs review", `Order ${order.orderNumber}: ${error.message}`);
      return;
    }
    throw error;
  }
}

/** Capture id behind a refund/reversal resource: its "up" link, or the resource itself when it is a capture. */
function captureIdFromResource(event: PayPalWebhookEvent) {
  const up = event.resource.links?.find((link) => link.rel === "up")?.href;
  const fromLink = up ? /\/captures\/([^/?#]+)/.exec(up)?.[1] : undefined;
  if (fromLink) return fromLink;
  return event.resource.supplementary_data?.related_ids?.order_id ? event.resource.id : undefined;
}

async function handleEvent(event: PayPalWebhookEvent) {
  switch (event.event_type) {
    case "CHECKOUT.ORDER.APPROVED":
    case "CHECKOUT.ORDER.COMPLETED":
      await settleFromPayPalOrderId(event.resource.id);
      return;
    case "PAYMENT.CAPTURE.COMPLETED":
    case "PAYMENT.CAPTURE.PENDING":
    case "PAYMENT.CAPTURE.DENIED":
    case "PAYMENT.CAPTURE.DECLINED":
      await settleFromPayPalOrderId(event.resource.supplementary_data?.related_ids?.order_id);
      return;
    case "CUSTOMER.DISPUTE.CREATED":
    case "CUSTOMER.DISPUTE.UPDATED":
    case "CUSTOMER.DISPUTE.RESOLVED": {
      const disputeId = event.resource.dispute_id ?? event.resource.id;
      if (!disputeId) throw new Error(`${event.event_type} has no dispute id.`);
      await syncPayPalDispute(disputeId, event.id);
      return;
    }
    case "PAYMENT.CAPTURE.REFUNDED": {
      const refundId = event.resource.id;
      if (!refundId) throw new Error("PAYMENT.CAPTURE.REFUNDED has no refund id.");
      // Refunds issued by the return / delivery-dispute workflows settle through those workflows.
      if (await syncPayPalWorkflowRefund(refundId)) return;
      // Otherwise the refund was issued in PayPal directly: re-read it from the API.
      const refund = await getPayPalRefund(refundId);
      const up = refund.links?.find((link) => link.rel === "up")?.href;
      const captureId = up ? /\/captures\/([^/?#]+)/.exec(up)?.[1] : captureIdFromResource(event);
      if (!captureId) throw new Error(`Refund ${refundId} has no capture reference.`);
      if (refund.status !== "COMPLETED") return; // PayPal sends REFUNDED again when a pending refund completes.
      await recordCaptureMoneyBack({
        kind: "REFUNDED",
        captureId,
        providerEventResourceId: refundId,
        amountCents: refund.amount ? payPalValueToCents(refund.amount.value) : null,
        eventId: event.id
      });
      return;
    }
    case "PAYMENT.CAPTURE.REVERSED": {
      const captureId = captureIdFromResource(event);
      const resourceId = event.resource.id;
      if (!captureId || !resourceId) throw new Error("PAYMENT.CAPTURE.REVERSED has no capture reference.");
      const value = event.resource.amount?.value.replace(/^-/, "");
      await recordCaptureMoneyBack({
        kind: "REVERSED",
        captureId,
        providerEventResourceId: resourceId,
        amountCents: value ? payPalValueToCents(value) : null,
        eventId: event.id
      });
      return;
    }
    case "PAYMENT.PAYOUTS-ITEM.SUCCEEDED":
    case "PAYMENT.PAYOUTS-ITEM.FAILED":
    case "PAYMENT.PAYOUTS-ITEM.BLOCKED":
    case "PAYMENT.PAYOUTS-ITEM.CANCELED":
    case "PAYMENT.PAYOUTS-ITEM.DENIED":
    case "PAYMENT.PAYOUTS-ITEM.HELD":
    case "PAYMENT.PAYOUTS-ITEM.REFUNDED":
    case "PAYMENT.PAYOUTS-ITEM.RETURNED":
    case "PAYMENT.PAYOUTS-ITEM.UNCLAIMED": {
      // Vendor PayPal payout. Re-fetch the item; its sender_item_id is our VendorPayout id.
      const payoutItemId = event.resource.payout_item_id ?? event.resource.id;
      if (!payoutItemId) throw new Error(`${event.event_type} has no payout item reference.`);
      const item = await getPayPalPayoutItem(payoutItemId);
      const payoutId = item.payout_item?.sender_item_id;
      if (!payoutId) return;
      const payout = await prisma.vendorPayout.findUnique({ where: { id: payoutId }, select: { id: true } });
      if (!payout) {
        console.warn("PayPal payout webhook references an unknown vendor payout.", { payoutItemId });
        return;
      }
      await applyPayPalPayoutItem(payout.id, item);
      return;
    }
    default:
      return;
  }
}

export async function POST(request: Request) {
  if (!process.env.PAYPAL_WEBHOOK_ID) return NextResponse.json({ error: "PayPal webhook is not configured." }, { status: 503 });
  const rawBody = await request.text();
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const parsed = paypalWebhookEventSchema.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "Invalid PayPal event." }, { status: 400 });

  let verified = false;
  try {
    verified = await verifyPayPalWebhook(request.headers, rawBody);
  } catch (error) {
    console.error("PayPal webhook verification request failed.", error);
    return NextResponse.json({ error: "PayPal webhook verification is unavailable; retry later." }, { status: 503 });
  }
  if (!verified) {
    console.error("PayPal webhook signature verification failed.", { eventId: parsed.data.id, type: parsed.data.event_type });
    return NextResponse.json({ error: "Invalid PayPal webhook signature." }, { status: 400 });
  }

  const event = parsed.data;
  try {
    const previous = await prisma.payPalWebhookEvent.findUnique({ where: { id: event.id }, select: { status: true } });
    if (previous?.status === "PROCESSED") return NextResponse.json({ received: true });
    await prisma.payPalWebhookEvent.upsert({
      where: { id: event.id },
      update: { eventType: event.event_type, status: "PROCESSING", lastError: null },
      create: { id: event.id, eventType: event.event_type, resourceId: event.resource.id ?? null, status: "PROCESSING" }
    });
    await handleEvent(event);
    await prisma.payPalWebhookEvent.update({ where: { id: event.id }, data: { status: "PROCESSED", processedAt: new Date(), lastError: null } });
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("PayPal webhook processing failed.", { eventId: event.id, type: event.event_type, error });
    const lastError = error instanceof Error ? error.message.slice(0, 1000) : "Unknown webhook processing error.";
    await prisma.payPalWebhookEvent.upsert({
      where: { id: event.id },
      update: { status: "FAILED", lastError },
      create: { id: event.id, eventType: event.event_type, resourceId: event.resource.id ?? null, status: "FAILED", lastError }
    });
    // Non-2xx makes PayPal retry the delivery.
    return NextResponse.json({ error: "PayPal webhook processing failed and will be retried." }, { status: 500 });
  }
}
