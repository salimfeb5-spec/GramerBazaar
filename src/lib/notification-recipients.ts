/**
 * Who receives account notification emails: the sign-in (primary) email plus the verified secondary
 * notification email (customers: User.secondaryNotificationEmail; vendors: Vendor.secondary…).
 * The secondary address is notification-only: it is never used to sign in.
 */
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendSecurityAlertEmail, sendVendorEventEmail } from "@/lib/account-email";
import { pushToUser } from "@/lib/push";
import { guestOrderPath } from "@/lib/guest-checkout";

export async function accountNotificationEmails(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true, secondaryNotificationEmail: true, secondaryNotificationEmailVerifiedAt: true,
      vendor: { select: { secondaryNotificationEmail: true, secondaryNotificationEmailVerifiedAt: true } }
    }
  });
  if (!user?.email) return [];
  const emails = [
    user.email,
    user.secondaryNotificationEmailVerifiedAt ? user.secondaryNotificationEmail : null,
    user.vendor?.secondaryNotificationEmailVerifiedAt ? user.vendor.secondaryNotificationEmail : null
  ].filter((email): email is string => Boolean(email)).map((email) => email.toLowerCase());
  return [...new Set(emails)].slice(0, 2);
}

function inBackground(run: () => Promise<unknown>) {
  const safe = () => run().catch((error: unknown) => console.error("Background notification failed.", error));
  try {
    after(safe);
  } catch {
    void safe();
  }
}

/** Security alert to both addresses (new device, new biometric login, password change …). */
export function sendSecurityAlert(userId: string, subject: string, message: string) {
  inBackground(async () => {
    for (const to of await accountNotificationEmails(userId)) await sendSecurityAlertEmail(to, subject, message).catch(() => undefined);
  });
}

/**
 * Customer order update (delivered, refund, return …): email to both addresses + browser push.
 * Runs after the response so it never delays or breaks the triggering action.
 */
export function notifyCustomer(userId: string, input: { orderId?: string | null; subject: string; message: string; url: string; emailType: string; push?: boolean }) {
  inBackground(async () => {
    const baseUrl = process.env.NEXTAUTH_URL;
    const order = input.orderId ? await prisma.order.findUnique({ where: { id: input.orderId }, select: { orderNumber: true, user: { select: { isGuest: true } } } }) : null;
    // Guest checkout customers have no account page: link to the signed guest order page.
    const guest = order?.user.isGuest === true && Boolean(input.orderId);
    const url = guest && input.orderId ? guestOrderPath(input.orderId) : input.url;
    for (const to of await accountNotificationEmails(userId)) {
      const activity = input.orderId
        ? await prisma.orderEmailActivity.create({ data: { orderId: input.orderId, userId, emailType: input.emailType, recipient: to, status: "PROCESSING" }, select: { id: true } }).catch(() => null)
        : null;
      try {
        await sendVendorEventEmail({
          to, subject: `${input.subject} - GramerBazaar`, intro: input.message, orderNumber: order?.orderNumber ?? "",
          actionUrl: baseUrl ? new URL(url, baseUrl).toString() : null, actionLabel: guest ? "View your order" : "View in your account"
        });
        if (activity) await prisma.orderEmailActivity.update({ where: { id: activity.id }, data: { status: "SENT", completedAt: new Date() } });
      } catch (error) {
        if (activity) await prisma.orderEmailActivity.update({ where: { id: activity.id }, data: { status: "FAILED", error: error instanceof Error ? error.message.slice(0, 500) : "Email failed.", completedAt: new Date() } }).catch(() => undefined);
      }
    }
    if (input.push !== false) await pushToUser(userId, { title: input.subject, body: input.message, url, tag: input.orderId ? `order-${input.orderId}` : undefined });
  });
}
