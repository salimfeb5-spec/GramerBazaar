import { NextResponse } from "next/server";
import { scheduleVendorOrderEventEmails } from "@/lib/vendor-notification-emails";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { applyEasyPostTracker } from "@/lib/easypost-workflow";
import { createEasyPostTracker, normalizeEasyPostStatus, type EasyPostTracker } from "@/lib/easypost";
import { prisma } from "@/lib/prisma";
import { buildCarrierTrackingUrl, getCarrierLabel } from "@/lib/carriers";
import { sendShipmentEmail } from "@/lib/shipment-emails";
import { shipmentRegistrationSchema } from "@/lib/shipment-registration";

export async function PATCH(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const blocked = await protectMutation(request, { key: "vendor-shipment-update", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") {
    return NextResponse.json({ error: "Only signed-in sellers can manage shipments." }, { status: 403 });
  }
  const parsed = shipmentRegistrationSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a carrier, valid tracking number, and courier name for other carriers." }, { status: 400 });
  const { orderId } = await params;
  try {
    const vendor = await prisma.vendor.findUnique({
      where: { userId: session.user.id },
      select: { id: true, name: true, isApproved: true }
    });
    if (!vendor?.isApproved) {
      return NextResponse.json({ error: "Your seller profile must be approved to manage shipments." }, { status: 403 });
    }

    const vendorItems = await prisma.orderItem.findMany({
      where: {
        orderId,
        vendorId: vendor.id,
        order: { OR: [{ status: { in: ["PAID", "CONFIRMED", "PROCESSING", "SHIPPED"] } }, { status: "PENDING", paymentMethod: "CASH_ON_DELIVERY" }] }
      },
      select: { id: true }
    });
    if (!vendorItems.length) {
      return NextResponse.json({ error: "There are no fulfillable items from your shop in that order." }, { status: 404 });
    }

    const existing = await prisma.shipment.findUnique({
      where: { orderId_vendorId: { orderId, vendorId: vendor.id } }
    });
    if (existing?.status === "DELIVERED" || existing?.status === "CANCELLED") {
      return NextResponse.json({ error: "This shipment can no longer be changed." }, { status: 409 });
    }
    if (existing?.easypostSyncStatus === "CREATING") {
      const staleClaim = new Date(Date.now() - 10 * 60 * 1000);
      if (existing.updatedAt > staleClaim) {
        return NextResponse.json({ error: "Courier tracking registration is already in progress. Refresh the page shortly." }, { status: 409 });
      }
      await prisma.shipment.updateMany({
        where: { id: existing.id, easypostSyncStatus: "CREATING", updatedAt: { lte: staleClaim } },
        data: { easypostSyncStatus: "FAILED" }
      });
    }
    if (existing?.easypostTrackerId) {
      if (existing.carrier === parsed.data.carrier && existing.trackingNumber === parsed.data.trackingNumber) {
        return NextResponse.json({ shipment: existing });
      }
      return NextResponse.json({ error: "Courier tracking is already registered and cannot be replaced." }, { status: 409 });
    }
    if (existing?.status === "TRACKING_UNAVAILABLE") {
      return NextResponse.json({ error: "This shipment is already marked as shipped. Contact an administrator to update it." }, { status: 409 });
    }
    if (existing?.trackingNumber && (
      existing.carrier !== parsed.data.carrier || existing.trackingNumber !== parsed.data.trackingNumber
    )) {
      return NextResponse.json({ error: "A failed tracking registration must be retried with the same carrier and tracking number." }, { status: 409 });
    }

    let shipment = await prisma.shipment.upsert({
      where: { orderId_vendorId: { orderId, vendorId: vendor.id } },
      update: {},
      create: {
        orderId,
        vendorId: vendor.id,
        carrier: parsed.data.carrier,
        courierName: parsed.data.courierName || null,
        shippingNotes: parsed.data.shippingNotes || null,
        trackingNumber: parsed.data.trackingNumber,
        trackingUrl: buildCarrierTrackingUrl(parsed.data.carrier, parsed.data.trackingNumber)
      }
    });
    if (!shipment.trackingNumber && !shipment.easypostTrackerId) {
      await prisma.shipment.updateMany({
        where: { id: shipment.id, trackingNumber: null, easypostTrackerId: null, easypostSyncStatus: { in: ["NOT_STARTED", "FAILED"] } },
        data: {
          carrier: parsed.data.carrier,
          trackingNumber: parsed.data.trackingNumber,
          courierName: parsed.data.courierName || null,
          shippingNotes: parsed.data.shippingNotes || null,
          trackingUrl: buildCarrierTrackingUrl(parsed.data.carrier, parsed.data.trackingNumber)
        }
      });
      shipment = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    }
    if (shipment.carrier !== parsed.data.carrier || shipment.trackingNumber !== parsed.data.trackingNumber) {
      return NextResponse.json({ error: "Shipment details changed. Refresh the page before trying again." }, { status: 409 });
    }
    if (parsed.data.carrier === "OTHER") {
      const manual = await prisma.$transaction(async (transaction) => {
        const claimed = await transaction.shipment.updateMany({
          where: { id: shipment.id, easypostTrackerId: null, easypostSyncStatus: { in: ["NOT_STARTED", "FAILED"] } },
          data: { status: "TRACKING_UNAVAILABLE", easypostSyncStatus: "TRACKING_UNAVAILABLE", shippedAt: new Date() }
        });
        if (claimed.count !== 1) throw new Error("Shipment registration is already in progress.");
        await transaction.order.updateMany({
          where: { id: orderId, status: { in: ["PAID", "CONFIRMED", "PROCESSING", "PENDING"] } },
          data: { status: "SHIPPED" }
        });
        const order = await transaction.order.findUniqueOrThrow({
          where: { id: orderId }, select: { orderNumber: true, userId: true }
        });
        await transaction.notification.create({
          data: {
            userId: order.userId, orderId, href: `/orders/${orderId}`,
            type: "ORDER_SHIPPED", title: "Vendor shipped your order",
            message: `${vendor.name} shipped part of order ${order.orderNumber} via ${parsed.data.courierName}. Automatic tracking is unavailable.`
          }
        });
        return { order, shipment: await transaction.shipment.findUniqueOrThrow({ where: { id: shipment.id } }) };
      });
      await sendShipmentEmail({
        orderId, orderNumber: manual.order.orderNumber, userId: manual.order.userId, vendorName: vendor.name,
        carrier: parsed.data.courierName!, trackingNumber: parsed.data.trackingNumber,
        trackingUrl: null, status: "SHIPPED", headline: "Shipment sent; automatic tracking unavailable", shouldSend: true
      });
      scheduleVendorOrderEventEmails({ orderId, vendorIds: [vendor.id], event: "ORDER_SHIPPED", detail: `Shipped via ${parsed.data.courierName ?? "courier"}${parsed.data.trackingNumber ? `, tracking ${parsed.data.trackingNumber}` : ""}.` });
      return NextResponse.json({ shipment: manual.shipment, warning: "Automatic tracking is unavailable. An administrator must confirm delivery." });
    }
    const claimed = await prisma.shipment.updateMany({
      where: { id: shipment.id, easypostTrackerId: null, easypostSyncStatus: { in: ["NOT_STARTED", "FAILED"] } },
      data: { easypostSyncStatus: "CREATING" }
    });
    if (claimed.count !== 1) {
      return NextResponse.json({ error: "Courier tracking registration is already in progress. Refresh the page shortly." }, { status: 409 });
    }

    let tracker: EasyPostTracker;
    try {
      const order = await prisma.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { orderNumber: true, userId: true }
      });
      tracker = await createEasyPostTracker({
        carrier: parsed.data.carrier,
        trackingNumber: parsed.data.trackingNumber
      });
      await prisma.$transaction(async (transaction) => {
        await transaction.shipment.update({
          where: { id: shipment.id },
          data: {
            easypostTrackerId: tracker.id,
            easypostCarrier: tracker.carrier ?? null,
            easypostStatus: tracker.status ?? null,
            easypostSyncStatus: "ACTIVE",
            status: normalizeEasyPostStatus(tracker.status, tracker.status_detail),
            shippedAt: new Date()
          }
        });
        await transaction.order.updateMany({
          where: { id: orderId, status: { in: ["PAID", "CONFIRMED", "PROCESSING", "PENDING"] } },
          data: { status: "SHIPPED" }
        });
        await transaction.notification.createMany({
          data: [
            {
              userId: order.userId,
              orderId,
              href: `/orders/${orderId}`,
              type: "ORDER_SHIPPED",
              title: "Vendor shipped your order",
              message: `${vendor.name} shipped part of order ${order.orderNumber}.`
            },
            {
              userId: order.userId,
              orderId,
              href: `/orders/${orderId}`,
              type: "TRACKING_ADDED",
              title: "Tracking number added",
              message: `${getCarrierLabel(parsed.data.carrier)} tracking ${parsed.data.trackingNumber} is available for order ${order.orderNumber}.`
            }
          ]
        });
      });
      await applyEasyPostTracker(tracker);
      await sendShipmentEmail({
        orderId,
        orderNumber: order.orderNumber,
        userId: order.userId,
        vendorName: vendor.name,
        carrier: parsed.data.carrier,
        trackingNumber: parsed.data.trackingNumber,
        trackingUrl: shipment.trackingUrl,
        status: "SHIPPED",
        headline: "Tracking number added",
        shouldSend: true
      });
      const saved = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
      scheduleVendorOrderEventEmails({ orderId, vendorIds: [vendor.id], event: "ORDER_SHIPPED", detail: `Shipped via ${parsed.data.carrier}, tracking ${parsed.data.trackingNumber}.` });
      return NextResponse.json({ shipment: saved });
    } catch (error) {
      await prisma.shipment.updateMany({
        where: { id: shipment.id, easypostTrackerId: null },
        data: { easypostSyncStatus: "FAILED" }
      });
      console.error("EasyPost tracker registration failed.", {
        shipmentId: shipment.id,
        error: error instanceof Error ? error.message : "Unknown EasyPost error."
      });
      return NextResponse.json({
        error: error instanceof Error && error.message.includes("not configured")
          ? error.message
          : "We could not register this tracking number with EasyPost. Please try again."
      }, { status: 502 });
    }
  } catch (error) {
    console.error("Vendor shipment update failed.", error);
    return NextResponse.json({ error: "We could not save shipment tracking." }, { status: 500 });
  }
}
