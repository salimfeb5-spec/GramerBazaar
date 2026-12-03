/**
 * Vendor order notification emails, sent to the account (primary) email AND the verified secondary
 * notification email (max 2 addresses). Events: new order / paid, shipped, delivered, refund request,
 * return / replacement request. Each delivery is recorded in OrderEmailActivity.
 */
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendVendorEventEmail } from "@/lib/account-email";

export type VendorOrderEvent = "ORDER_PAID" | "ORDER_SHIPPED" | "ORDER_DELIVERED" | "REFUND_REQUEST" | "RETURN_REQUEST" | "REPLACEMENT_REQUEST";

const subjects: Record<VendorOrderEvent, (order: string) => string> = {
  ORDER_PAID: (order) => `Order ${order} paid`,
  ORDER_SHIPPED: (order) => `Order ${order} shipped`,
  ORDER_DELIVERED: (order) => `Order ${order} delivered`,
  REFUND_REQUEST: (order) => `Refund request for order ${order}`,
  RETURN_REQUEST: (order) => `Return request for order ${order}`,
  REPLACEMENT_REQUEST: (order) => `Replacement request for order ${order}`
};

const intros: Record<VendorOrderEvent, string> = {
  ORDER_PAID: "Payment for this order is confirmed.",
  ORDER_SHIPPED: "This order is marked as shipped.",
  ORDER_DELIVERED: "This order was delivered. The customer's return window has started.",
  REFUND_REQUEST: "The customer reported a delivery problem and requested a refund. Your payout for this order is paused while it is reviewed.",
  RETURN_REQUEST: "The customer requested a return.",
  REPLACEMENT_REQUEST: "The customer requested a replacement."
};

const paths: Record<VendorOrderEvent, (orderId: string) => string> = {
  ORDER_PAID: (orderId) => `/vendor/orders/${orderId}`,
  ORDER_SHIPPED: (orderId) => `/vendor/orders/${orderId}`,
  ORDER_DELIVERED: (orderId) => `/vendor/orders/${orderId}`,
  REFUND_REQUEST: (orderId) => `/vendor/orders/${orderId}`,
  RETURN_REQUEST: () => "/vendor/returns",
  REPLACEMENT_REQUEST: () => "/vendor/returns"
};

/** Primary (login) email plus the verified secondary notification email, de-duplicated. */
export async function vendorNotificationRecipients(vendorId: string) {
  const vendor = await prisma.vendor.findUnique({
    where: { id: vendorId },
    select: { userId: true, secondaryNotificationEmail: true, secondaryNotificationEmailVerifiedAt: true, user: { select: { email: true } } }
  });
  if (!vendor) return { userId: null, emails: [] as string[] };
  const emails = [vendor.user.email, vendor.secondaryNotificationEmailVerifiedAt ? vendor.secondaryNotificationEmail : null]
    .filter((email): email is string => Boolean(email))
    .map((email) => email.toLowerCase());
  return { userId: vendor.userId, emails: [...new Set(emails)].slice(0, 2) };
}

export async function sendVendorOrderEventEmails(input: { orderId: string; vendorIds: string[]; event: VendorOrderEvent; detail?: string }) {
  const order = await prisma.order.findUnique({ where: { id: input.orderId }, select: { orderNumber: true } });
  if (!order) return;
  const baseUrl = process.env.NEXTAUTH_URL;
  for (const vendorId of [...new Set(input.vendorIds)]) {
    const { userId, emails } = await vendorNotificationRecipients(vendorId);
    for (const to of emails) {
      const activity = await prisma.orderEmailActivity.create({
        data: { orderId: input.orderId, vendorId, userId, emailType: `VENDOR_${input.event}`, recipient: to, status: "PROCESSING" },
        select: { id: true }
      });
      try {
        await sendVendorEventEmail({
          to,
          subject: `${subjects[input.event](order.orderNumber)} - GramerBazaar`,
          intro: intros[input.event],
          orderNumber: order.orderNumber,
          detail: input.detail,
          actionUrl: baseUrl ? new URL(paths[input.event](input.orderId), baseUrl).toString() : null
        });
        await prisma.orderEmailActivity.update({ where: { id: activity.id }, data: { status: "SENT", completedAt: new Date() } });
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 1000) : "Email failed.";
        await prisma.orderEmailActivity.update({ where: { id: activity.id }, data: { status: "FAILED", error: message, completedAt: new Date() } });
        console.error("Vendor order event email failed.", { orderId: input.orderId, vendorId, event: input.event, error });
      }
    }
  }
}

/**
 * Send after the response (and after the surrounding transaction commits). Outside a request scope
 * (scripts, tests) it sends immediately in the background.
 */
export function scheduleVendorOrderEventEmails(input: { orderId: string; vendorIds: string[]; event: VendorOrderEvent; detail?: string }) {
  if (!input.vendorIds.length) return;
  const run = () => sendVendorOrderEventEmails(input).catch((error: unknown) => console.error("Vendor order event emails failed.", error));
  try {
    after(run);
  } catch {
    void run();
  }
}
