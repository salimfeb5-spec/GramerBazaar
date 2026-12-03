import { prisma } from "@/lib/prisma";
import { sendVendorOrderEmail } from "@/lib/account-email";
import { vendorNotificationRecipients } from "@/lib/vendor-notification-emails";

export async function processVendorOrderEmailDeliveries(orderId?: string) {
  const pending = await prisma.vendorOrderEmailDelivery.findMany({
    where: { ...(orderId ? { orderId } : {}), status: { in: ["PENDING", "FAILED"] } },
    select: { id: true, orderId: true, vendorId: true }
  });
  let sent = 0;
  let failed = 0;

  for (const delivery of pending) {
    const claimed = await prisma.vendorOrderEmailDelivery.updateMany({
      where: { id: delivery.id, status: { in: ["PENDING", "FAILED"] } },
      data: { status: "SENDING", attempts: { increment: 1 }, lastError: null }
    });
    if (claimed.count !== 1) continue;

    let activityId: string | null = null;
    try {
      const [recipients, items, order] = await Promise.all([
        vendorNotificationRecipients(delivery.vendorId),
        prisma.orderItem.findMany({
          where: { orderId: delivery.orderId, vendorId: delivery.vendorId },
          select: { productName: true, quantity: true },
          orderBy: { productName: "asc" }
        }),
        prisma.order.findUnique({ where: { id: delivery.orderId }, select: { orderNumber: true, createdAt: true, paymentStatus: true } })
      ]);
      // Primary (account) email and the verified secondary notification email.
      const [primary, ...others] = recipients.emails;
      activityId = (await prisma.orderEmailActivity.create({
        data: {
          orderId: delivery.orderId,
          vendorId: delivery.vendorId,
          userId: recipients.userId,
          emailType: "VENDOR_NEW_ORDER",
          recipient: primary ?? "",
          status: "PROCESSING"
        },
        select: { id: true }
      })).id;
      if (!primary) throw new Error("Vendor email address is not available.");
      if (!items.length || !order) throw new Error("Vendor order email details are not available.");
      const paid = order.paymentStatus === "PAID";
      await sendVendorOrderEmail(primary, order.orderNumber, order.createdAt, items, paid);
      await prisma.$transaction([
        prisma.orderEmailActivity.update({
          where: { id: activityId },
          data: { status: "SENT", completedAt: new Date() }
        }),
        prisma.vendorOrderEmailDelivery.update({
          where: { id: delivery.id },
          data: { status: "SENT", sentAt: new Date() }
        })
      ]);
      for (const to of others) {
        const copy = await prisma.orderEmailActivity.create({
          data: { orderId: delivery.orderId, vendorId: delivery.vendorId, userId: recipients.userId, emailType: "VENDOR_NEW_ORDER", recipient: to, status: "PROCESSING" },
          select: { id: true }
        });
        try {
          await sendVendorOrderEmail(to, order.orderNumber, order.createdAt, items, paid);
          await prisma.orderEmailActivity.update({ where: { id: copy.id }, data: { status: "SENT", completedAt: new Date() } });
        } catch (copyError) {
          await prisma.orderEmailActivity.update({ where: { id: copy.id }, data: { status: "FAILED", error: copyError instanceof Error ? copyError.message.slice(0, 1000) : "Email failed.", completedAt: new Date() } });
        }
      }
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 1000) : "Unknown email delivery error.";
      if (activityId) {
        await prisma.orderEmailActivity.update({
          where: { id: activityId },
          data: { status: "FAILED", error: message, completedAt: new Date() }
        });
      } else {
        await prisma.orderEmailActivity.create({
          data: {
            orderId: delivery.orderId,
            vendorId: delivery.vendorId,
            emailType: "VENDOR_NEW_ORDER",
            recipient: "",
            status: "FAILED",
            error: message,
            completedAt: new Date()
          }
        });
      }
      await prisma.vendorOrderEmailDelivery.update({
        where: { id: delivery.id },
        data: { status: "FAILED", lastError: message }
      });
      console.error("Vendor new-order email delivery failed.", { orderId: delivery.orderId, vendorId: delivery.vendorId, error });
      failed += 1;
    }
  }
  return { sent, failed };
}
