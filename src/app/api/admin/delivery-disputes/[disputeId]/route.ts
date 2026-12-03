import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { settleDeliveryDisputeRefund, startDeliveryDisputeRefund } from "@/lib/delivery-dispute-workflow";
import { isAdminRole } from "@/lib/admin-roles";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["approveDelivery", "rejectClaim"]) }),
  z.object({ action: z.enum(["approveRefund", "carrierLoss"]) }),
  z.object({ action: z.literal("retryRefundReversal") }),
  z.object({ action: z.enum(["manualSettlement", "closeCase", "reopen"]), reason: z.string().trim().min(5).max(1000) }),
  z.object({ action: z.literal("manualReview") })
]);
const returnWindowMs = 7 * 24 * 60 * 60 * 1000;
const blockingStatuses = ["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW", "REFUND_APPROVED", "CARRIER_LOSS"] as const;
const finalStatuses = ["DELIVERY_CONFIRMED", "CLAIM_REJECTED", "SETTLED", "CLOSED", "RESOLVED_DELIVERED", "RESOLVED_REFUNDED"] as const;

async function notifyDisputeParties(orderId: string, customerId: string, title: string, body: string) {
  const vendors = await prisma.orderItem.findMany({
    where: { orderId, vendorId: { not: null } },
    select: { vendor: { select: { userId: true } } },
    distinct: ["vendorId"]
  });
  const userIds = new Set([customerId, ...vendors.flatMap(({ vendor }) => vendor ? [vendor.userId] : [])]);
  await prisma.notification.createMany({ data: [...userIds].map((userId) => ({ userId, title, message: body })) });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ disputeId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-delivery-dispute", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid dispute resolution and include a reason when required." }, { status: 400 });
  const { disputeId } = await params;
  const reason = "reason" in parsed.data ? parsed.data.reason : "";
  const dispute = await prisma.deliveryDispute.findUnique({
    where: { id: disputeId },
    include: { order: { select: { id: true, orderNumber: true, status: true, paymentStatus: true, userId: true } } }
  });
  if (!dispute) return NextResponse.json({ error: "Delivery dispute not found." }, { status: 404 });
  const action = parsed.data.action;

  if (action === "retryRefundReversal") {
    const refund = await prisma.deliveryDisputeRefund.findUnique({
      where: { disputeId },
      include: { allocations: { select: { reversalStatus: true } } }
    });
    if (!refund || refund.status !== "succeeded" || !refund.allocations.some((item) => item.reversalStatus === "FAILED")) {
      return NextResponse.json({ error: "No failed vendor transfer reversal is available to retry." }, { status: 409 });
    }
    try {
      const result = await settleDeliveryDisputeRefund(refund.id, getStripe());
      await prisma.deliveryDisputeAudit.create({
        data: { disputeId, actorId: session.user.id, action: "ADMIN_RETRIED_TRANSFER_REVERSAL" }
      });
      return NextResponse.json(result);
    } catch (error) {
      console.error("Could not retry delivery-dispute transfer reversal.", error);
      return NextResponse.json({ error: "The transfer reversal could not be retried." }, { status: 502 });
    }
  }

  if (action === "reopen") {
    if (!finalStatuses.includes(dispute.status as (typeof finalStatuses)[number]) ||
      dispute.order.paymentStatus !== "PAID" ||
      ["PAID_OUT", "COMPLETED", "REFUNDED"].includes(dispute.order.status)) {
      return NextResponse.json({ error: "Only an unpaid, unresolved delivery case can be reopened." }, { status: 409 });
    }
    await prisma.$transaction([
      prisma.deliveryDispute.update({
        where: { id: disputeId },
        data: { status: "UNDER_REVIEW", resolution: `Reopened: ${reason}`, resolvedAt: null }
      }),
      prisma.deliveryDisputeAudit.create({
        data: { disputeId, actorId: session.user.id, action: "ADMIN_REOPENED", details: { reason } }
      })
    ]);
    await notifyDisputeParties(dispute.order.id, dispute.order.userId, "Delivery dispute reopened", `Marketplace support reopened the delivery case for order ${dispute.order.orderNumber}. Payout remains paused.`);
    return NextResponse.json({ status: "UNDER_REVIEW" });
  }

  if (action === "approveRefund" || action === "carrierLoss") {
    try {
      const result = await startDeliveryDisputeRefund(
        disputeId,
        session.user.id,
        getStripe(),
        action === "carrierLoss" ? "CARRIER_LOSS" : "REFUND_APPROVED"
      );
      return NextResponse.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not process the delivery-dispute refund.";
      if (message.includes("not found") || message.includes("not open") || message.includes("does not have a refundable")) {
        return NextResponse.json({ error: message }, { status: 409 });
      }
      console.error("Delivery-dispute refund failed.", error);
      return NextResponse.json({ error: "The Stripe refund could not be completed. The dispute remains under review and can be retried." }, { status: 502 });
    }
  }

  if (action === "closeCase" && !finalStatuses.includes(dispute.status as (typeof finalStatuses)[number])) {
    return NextResponse.json({ error: "Resolve the dispute before closing it." }, { status: 409 });
  }
  if (!["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW", "DELIVERY_CONFIRMED", "CLAIM_REJECTED", "SETTLED", "RESOLVED_DELIVERED", "RESOLVED_REFUNDED"].includes(dispute.status)) {
    return NextResponse.json({ error: "This delivery dispute cannot use that action in its current state." }, { status: 409 });
  }

  if (action === "manualReview") {
    await prisma.$transaction([
      prisma.deliveryDispute.update({
        where: { id: disputeId },
        data: { status: "UNDER_REVIEW", resolution: "Administrator kept the payout hold for review." }
      }),
      prisma.deliveryDisputeAudit.create({
        data: { disputeId, actorId: session.user.id, action: "ADMIN_MANUAL_REVIEW" }
      })
    ]);
    await notifyDisputeParties(dispute.order.id, dispute.order.userId, "Delivery issue under review", `Marketplace support is reviewing the delivery issue for order ${dispute.order.orderNumber}. Vendor payout remains paused.`);
    return NextResponse.json({ status: "UNDER_REVIEW" });
  }

  const status = action === "approveDelivery" ? "DELIVERY_CONFIRMED"
    : action === "rejectClaim" ? "CLAIM_REJECTED"
      : action === "manualSettlement" ? "SETTLED" : "CLOSED";
  if (action === "closeCase" && !reason.trim()) {
    return NextResponse.json({ error: "A closure reason is required." }, { status: 400 });
  }
  const now = new Date();
  const returnWindowEndsAt = new Date(now.getTime() + returnWindowMs);
  const startsWindow = await prisma.$transaction(async (transaction) => {
    const updated = await transaction.deliveryDispute.updateMany({
      where: { id: disputeId, status: dispute.status },
      data: {
        status,
        resolution: action === "manualSettlement" || action === "closeCase"
          ? reason
          : action === "approveDelivery" ? "Administrator confirmed delivery." : "Administrator rejected the customer delivery claim.",
        resolvedAt: now
      }
    });
    if (updated.count !== 1) throw new Error("Delivery dispute status changed before resolution.");
    await transaction.deliveryDisputeAudit.create({
      data: {
        disputeId,
        actorId: session.user.id,
        action: `ADMIN_${action.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`,
        details: action === "manualSettlement" || action === "closeCase" ? { reason } : {}
      }
    });
    const remaining = await transaction.deliveryDispute.count({
      where: { orderId: dispute.order.id, status: { in: [...blockingStatuses] } }
    });
    if (remaining === 0 && dispute.order.status === "DELIVERY_PENDING_CONFIRMATION") {
      const orderUpdated = await transaction.order.updateMany({
        where: { id: dispute.order.id, status: "DELIVERY_PENDING_CONFIRMATION" },
        data: { status: "RETURN_WINDOW_ACTIVE", deliveryAcceptedAt: now, returnWindowEndsAt }
      });
      if (orderUpdated.count !== 1) throw new Error("The associated order is no longer awaiting delivery confirmation.");
      return true;
    }
    return false;
  });
  await notifyDisputeParties(
    dispute.order.id,
    dispute.order.userId,
    "Delivery dispute resolved",
    startsWindow
      ? `The delivery case for order ${dispute.order.orderNumber} was resolved. Your seven-day return window starts now.`
      : `The delivery case for order ${dispute.order.orderNumber} was resolved as ${status.replaceAll("_", " ").toLowerCase()}.`
  );
  return NextResponse.json({ status, returnWindowStarted: startsWindow, ...(startsWindow ? { returnWindowEndsAt: returnWindowEndsAt.toISOString() } : {}) });
}
