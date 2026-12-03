import { randomUUID } from "node:crypto";
import { scheduleVendorOrderEventEmails } from "@/lib/vendor-notification-emails";
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { beginReturnWindow } from "@/lib/order-payout-workflow";
import { ADMIN_ROLES } from "@/lib/admin-roles";

const deliveryActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept") }),
  z.object({
    action: z.literal("report"),
    reason: z.enum(["PACKAGE_NOT_RECEIVED", "WRONG_ADDRESS", "DAMAGED_PACKAGE", "MISSING_PACKAGE", "OTHER"]),
    details: z.string().trim().max(2000).optional()
  })
]);

export async function POST(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const blocked = await protectMutation(request, { key: "delivery-confirmation", limit: 10, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "CUSTOMER") {
    return NextResponse.json({ error: "Sign in as the customer who placed the order." }, { status: 403 });
  }
  const parsed = deliveryActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Submit a valid delivery confirmation or issue report." }, { status: 400 });
  const { orderId } = await params;
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId: session.user.id },
    select: { id: true, orderNumber: true, status: true, userId: true, deliveryMarkedAt: true, disputeWindowEndsAt: true }
  });
  if (!order) return NextResponse.json({ error: "Order not found." }, { status: 404 });
  const now = new Date();
  if (order.disputeWindowEndsAt && order.disputeWindowEndsAt < now) {
    return NextResponse.json({ error: "The 48-hour response period has ended." }, { status: 409 });
  }

  if (parsed.data.action === "accept") {
    if (order.status !== "DELIVERY_PENDING_CONFIRMATION") {
      return NextResponse.json({ error: "This order is not awaiting delivery confirmation." }, { status: 409 });
    }
    try {
      const accepted = await beginReturnWindow(orderId, session.user.id);
      if (!accepted) return NextResponse.json({ error: "The delivery could not be accepted because an open delivery issue exists." }, { status: 409 });
      return NextResponse.json({ status: "RETURN_WINDOW_ACTIVE" });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Could not accept delivery." }, { status: 409 });
    }
  }

  if (parsed.data.action !== "report") {
    return NextResponse.json({ error: "Submit a delivery issue report." }, { status: 400 });
  }
  const reportReason = parsed.data.reason;
  const reportDetails = parsed.data.details || null;
  let disputeVendorIds: string[] = [];

  try {
    const dispute = await prisma.$transaction(async (transaction) => {
      const currentOrder = await transaction.order.findFirst({
        where: { id: orderId, userId: session.user.id },
        select: { status: true, disputeWindowEndsAt: true }
      });
      if (!currentOrder ||
        !["DELIVERY_PENDING_CONFIRMATION", "RETURN_WINDOW_ACTIVE"].includes(currentOrder.status) ||
        (currentOrder.disputeWindowEndsAt && currentOrder.disputeWindowEndsAt < new Date())) {
        throw new Error("The delivery issue reporting period has ended.");
      }
      const duplicate = await transaction.deliveryDispute.findFirst({
        where: { orderId, status: { in: ["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW", "REFUND_APPROVED", "CARRIER_LOSS"] } },
        select: { id: true }
      });
      if (duplicate) throw new Error("An open delivery issue already exists for this order.");
      const created = await transaction.deliveryDispute.create({
        data: {
          id: randomUUID(),
          orderId,
          customerId: session.user.id,
          reason: reportReason,
          details: reportDetails
        }
      });
      await transaction.deliveryDisputeAudit.create({
        data: {
          disputeId: created.id,
          actorId: session.user.id,
          action: "CUSTOMER_REPORTED",
          details: { reason: reportReason }
        }
      });
      await transaction.notification.create({
        data: { userId: session.user.id, title: "Delivery issue reported", message: `Your delivery issue for order ${order.orderNumber} is under review. Vendor payout is paused.` }
      });
      const vendors = await transaction.orderItem.findMany({
        where: { orderId, vendorId: { not: null } },
        select: { vendorId: true, vendor: { select: { userId: true } } },
        distinct: ["vendorId"]
      });
      disputeVendorIds = vendors.flatMap((item) => item.vendorId ? [item.vendorId] : []);
      const admins = await transaction.user.findMany({ where: { role: { in: [...ADMIN_ROLES] }, isActive: true }, select: { id: true } });
      const recipients = [...new Set([
        ...vendors.flatMap((item) => item.vendor ? [item.vendor.userId] : []),
        ...admins.map((admin) => admin.id)
      ])];
      if (recipients.length) {
        await transaction.notification.createMany({
          data: recipients.map((userId) => ({
            userId,
            title: "Delivery dispute created",
            message: `A delivery issue was reported for order ${order.orderNumber}. Vendor payout is paused.`
          }))
        });
      }
      return created;
    }, { isolationLevel: "Serializable" });
    scheduleVendorOrderEventEmails({ orderId, vendorIds: disputeVendorIds, event: "REFUND_REQUEST", detail: `Reason: ${reportReason}.` });
    return NextResponse.json({ disputeId: dispute.id, status: dispute.status }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message.includes("already exists")) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof Error && error.message.includes("reporting period has ended")) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("Could not create delivery dispute.", error);
    return NextResponse.json({ error: "We could not submit the delivery issue." }, { status: 500 });
  }
}
