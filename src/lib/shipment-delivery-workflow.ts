import { Prisma } from "@prisma/client";
import { notifyCustomer } from "@/lib/notification-recipients";
import { scheduleVendorOrderEventEmails } from "@/lib/vendor-notification-emails";
import { grantEligibleVipCustomers } from "@/lib/vip-customers";

const returnWindowMs = 7 * 24 * 60 * 60 * 1000;
const disputeWindowMs = 48 * 60 * 60 * 1000;

export async function startReturnWindowWhenAllShipmentsDelivered(
  transaction: Prisma.TransactionClient,
  orderId: string,
  source: "courier" | "admin" = "courier"
) {
  const vendors = await transaction.orderItem.findMany({
    where: { orderId, vendorId: { not: null } },
    select: { vendorId: true },
    distinct: ["vendorId"]
  });
  const vendorIds = vendors.flatMap(({ vendorId }) => vendorId ? [vendorId] : []);
  if (!vendorIds.length) return false;

  const shipments = await transaction.shipment.findMany({
    where: { orderId, vendorId: { in: vendorIds } },
    select: { status: true, deliveredAt: true }
  });
  if (shipments.length !== vendorIds.length ||
    shipments.some((shipment) => shipment.status !== "DELIVERED" || !shipment.deliveredAt)) {
    return false;
  }

  const deliveredAt = shipments.reduce((latest, shipment) =>
    shipment.deliveredAt && shipment.deliveredAt > latest ? shipment.deliveredAt : latest,
  shipments[0].deliveredAt!);
  const returnWindowEndsAt = new Date(deliveredAt.getTime() + returnWindowMs);
  const updated = await transaction.order.updateMany({
    where: {
      id: orderId,
      status: { in: ["SHIPPED", "DELIVERY_PENDING_CONFIRMATION"] },
      returnWindowEndsAt: null
    },
    data: {
      status: "RETURN_WINDOW_ACTIVE",
      deliveryMarkedAt: deliveredAt,
      deliveryAcceptedAt: deliveredAt,
      disputeWindowEndsAt: new Date(deliveredAt.getTime() + disputeWindowMs),
      returnWindowEndsAt
    }
  });
  if (updated.count !== 1) return false;

  const order = await transaction.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { orderNumber: true, userId: true }
  });
  await grantEligibleVipCustomers(transaction, order.userId);
  await transaction.notification.create({
    data: {
      userId: order.userId,
      orderId,
      href: `/orders/${orderId}`,
      type: "ORDER_DELIVERED",
      title: source === "courier" ? "Courier confirmed delivery" : "Delivery confirmed by marketplace support",
      message: source === "courier"
        ? `Your order ${order.orderNumber} was delivered by the carrier. The seven-day return window is now active.`
        : `Marketplace support confirmed delivery for order ${order.orderNumber}. The seven-day return window is now active.`
    }
  });
  const vendorRows = await transaction.orderItem.findMany({ where: { orderId, vendorId: { not: null } }, select: { vendorId: true }, distinct: ["vendorId"] });
  scheduleVendorOrderEventEmails({ orderId, vendorIds: vendorRows.flatMap((row) => row.vendorId ? [row.vendorId] : []), event: "ORDER_DELIVERED" });
  notifyCustomer(order.userId, { orderId, subject: `Order ${order.orderNumber} delivered`, message: `Your order ${order.orderNumber} was delivered. You have 7 days to request a return if something is wrong.`, url: `/orders/${orderId}`, emailType: "CUSTOMER_DELIVERED" });
  return true;
}
