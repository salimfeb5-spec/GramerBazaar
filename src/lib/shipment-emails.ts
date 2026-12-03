import { prisma } from "@/lib/prisma";
import { accountNotificationEmails } from "@/lib/notification-recipients";
import { schedulePushToUser } from "@/lib/push";
import { sendShipmentUpdateEmail } from "@/lib/account-email";
import { getCarrierLabel, resolveTrackingUrl } from "@/lib/carriers";
import { customerOrderPathFor } from "@/lib/guest-checkout";

const statusLabels: Record<string, string> = { SHIPPED: "Shipped", DELIVERED: "Delivered" };

export async function sendShipmentEmail(input: {
  orderId: string;
  orderNumber: string;
  userId: string;
  vendorName: string;
  carrier: string;
  trackingNumber: string;
  trackingUrl: string | null;
  status: string;
  headline: string;
  shouldSend: boolean;
}) {
  if (!input.shouldSend) return;
  let recipient = "";
  const activity = await prisma.orderEmailActivity.create({
    data: { orderId: input.orderId, userId: input.userId, emailType: "CUSTOMER_SHIPMENT_UPDATE", recipient, status: "PROCESSING" },
    select: { id: true }
  }).catch(() => null);
  try {
    const recipients = await accountNotificationEmails(input.userId);
    recipient = recipients.join(", ");
    if (!recipients.length) throw new Error("Customer email address is not available.");
    const orderPath = await customerOrderPathFor(input.userId, input.orderId);
    schedulePushToUser(input.userId, { title: input.status === "DELIVERED" ? "Your order was delivered" : "Your order shipped", body: `${input.vendorName}: ${input.headline} (order ${input.orderNumber}).`, url: orderPath, tag: `order-${input.orderId}` });
    for (const to of recipients) await sendShipmentUpdateEmail({
      to,
      orderId: input.orderId,
      orderNumber: input.orderNumber,
      vendorName: input.vendorName,
      carrier: getCarrierLabel(input.carrier),
      trackingNumber: input.trackingNumber,
      trackingUrl: resolveTrackingUrl({ carrier: input.carrier, trackingNumber: input.trackingNumber, trackingUrl: input.trackingUrl }),
      status: statusLabels[input.status] ?? input.status,
      headline: input.headline,
      orderPath
    });
    if (activity) await prisma.orderEmailActivity.update({ where: { id: activity.id }, data: { recipient, status: "SENT", completedAt: new Date() } });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 1000) : "Unknown email delivery error.";
    if (activity) await prisma.orderEmailActivity.update({ where: { id: activity.id }, data: { recipient, status: "FAILED", error: message, completedAt: new Date() } }).catch(() => null);
    console.error("Shipment update email failed.", { orderId: input.orderId, error: message });
  }
}
