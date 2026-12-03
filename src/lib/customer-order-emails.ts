import { prisma } from "@/lib/prisma";
import { accountNotificationEmails } from "@/lib/notification-recipients";
import { sendCustomerOrderConfirmationEmail } from "@/lib/account-email";
import { customerOrderPath, sendGuestAccountInvite } from "@/lib/guest-checkout";

export async function processCustomerOrderEmailDeliveries(orderId?: string) {
  const pending = await prisma.customerOrderEmailDelivery.findMany({
    where: { ...(orderId ? { orderId } : {}), status: { in: ["PENDING", "FAILED"] } },
    select: { id: true, orderId: true }
  });
  let sent = 0;
  let failed = 0;

  for (const delivery of pending) {
    const claimed = await prisma.customerOrderEmailDelivery.updateMany({
      where: { id: delivery.id, status: { in: ["PENDING", "FAILED"] } },
      data: { status: "SENDING", attempts: { increment: 1 }, lastError: null }
    });
    if (claimed.count !== 1) continue;

    let activityId: string | null = null;
    try {
      const order = await prisma.order.findUnique({
        where: { id: delivery.orderId },
        select: {
          orderNumber: true,
          createdAt: true,
          recipientName: true,
          addressLine: true,
          addressLine2: true,
          city: true,
          state: true,
          district: true,
          postalCode: true,
          country: true,
          total: true,
          currency: true,
          userId: true,
          guestAccountRequested: true,
          user: { select: { email: true, isGuest: true } },
          items: {
            orderBy: { productName: "asc" },
            select: { productName: true, quantity: true, unitPrice: true }
          }
        }
      });
      activityId = (await prisma.orderEmailActivity.create({
        data: {
          orderId: delivery.orderId,
          userId: order?.userId,
          emailType: "CUSTOMER_ORDER_CONFIRMATION",
          recipient: order?.user.email ?? "",
          status: "PROCESSING"
        },
        select: { id: true }
      })).id;
      if (!order) throw new Error("Customer order email details are not available.");
      if (!order.user.email) throw new Error("Customer email address is not available.");
      if (!order.items.length) throw new Error("Customer order has no items to confirm.");

      const confirmation = {
        customerName: order.recipientName,
        orderNumber: order.orderNumber,
        orderDate: order.createdAt,
        items: order.items.map((item) => ({
          productName: item.productName,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice)
        })),
        total: Number(order.total),
        currency: order.currency,
        shippingAddress: [
          order.addressLine,
          order.addressLine2,
          [order.city, order.district, order.state, order.postalCode].filter(Boolean).join(", "),
          order.country
        ].filter((line): line is string => Boolean(line)),
        // Guests have no account: link to the signed guest order page instead of /orders.
        orderPath: customerOrderPath(delivery.orderId, order.user.isGuest),
        isGuest: order.user.isGuest
      };
      await sendCustomerOrderConfirmationEmail({ to: order.user.email, ...confirmation });
      // Copy to the verified secondary notification email (notification only).
      for (const to of (await accountNotificationEmails(order.userId)).filter((email) => email !== order.user.email?.toLowerCase())) {
        await sendCustomerOrderConfirmationEmail({ to, ...confirmation }).catch((copyError: unknown) => console.error("Secondary order confirmation failed.", copyError));
      }
      // Guest ticked "Create account after purchase": email the set-password link with the confirmation.
      if (order.user.isGuest && order.guestAccountRequested) {
        await sendGuestAccountInvite(order.userId).catch((inviteError: unknown) => console.error("Guest account invite failed.", inviteError));
      }
      await prisma.$transaction([
        prisma.orderEmailActivity.update({
          where: { id: activityId },
          data: { status: "SENT", completedAt: new Date() }
        }),
        prisma.customerOrderEmailDelivery.update({
          where: { id: delivery.id },
          data: { status: "SENT", sentAt: new Date(), lastError: null }
        })
      ]);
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
            emailType: "CUSTOMER_ORDER_CONFIRMATION",
            recipient: "",
            status: "FAILED",
            error: message,
            completedAt: new Date()
          }
        });
      }
      await prisma.customerOrderEmailDelivery.update({
        where: { id: delivery.id },
        data: { status: "FAILED", lastError: message }
      });
      console.error("Customer order confirmation email failed.", { orderId: delivery.orderId, error });
      failed += 1;
    }
  }
  return { sent, failed };
}
