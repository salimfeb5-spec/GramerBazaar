import { prisma } from "@/lib/prisma";
import { sendSmtpEmail } from "@/lib/account-email";
import { emailFont, emailLang, emailTranslator } from "@/lib/i18n/email";
import { isOrderConfirmedForStaff, paymentStatusText } from "@/lib/staff-order-rules";

export { isOrderConfirmedForStaff, paymentStatusText };

/**
 * Staff order notifications: the Master Admin and every active Sub-Admin get a dashboard notification and an email
 * for each confirmed order (cash on delivery once placed; online payments once paid). Vendors keep their own
 * notifications (vendor-order-emails.ts). One row per (order, staff member) makes it duplicate-free; failed
 * emails are retried by the order cron. Nothing is sent for failed, cancelled or refunded orders.
 */
export const STAFF_ORDER_EMAIL_MAX_ATTEMPTS = 5;
/** Active Master Admin and Sub-Admin accounts with an email address. */
export async function activeStaffRecipients() {
  return prisma.user.findMany({ where: { role: { in: ["ADMIN", "SUB_ADMIN"] }, isActive: true, deletedAt: null, email: { not: null } }, select: { id: true, email: true } });
}

/** Creates the per-staff rows and dashboard notifications once for a confirmed order, then sends the emails. */
export async function notifyStaffOfOrder(orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, orderNumber: true, status: true, paymentStatus: true, paymentMethod: true, items: { select: { productName: true, quantity: true, vendor: { select: { name: true } } } } } });
  if (!order || !isOrderConfirmedForStaff(order)) return { queued: 0, sent: 0, failed: 0 };
  const staff = await activeStaffRecipients();
  const existing = new Set((await prisma.staffOrderNotification.findMany({ where: { orderId }, select: { userId: true } })).map((row) => row.userId));
  const fresh = staff.filter((member) => !existing.has(member.id));
  let queued = 0;
  const stores = [...new Set(order.items.map((item) => item.vendor?.name).filter(Boolean))].join(", ");
  const summary = order.items.map((item) => `${item.productName} × ${item.quantity}`).join(", ");
  for (const member of fresh) {
    try {
      await prisma.$transaction([
        prisma.staffOrderNotification.create({ data: { orderId, userId: member.id } }),
        prisma.notification.create({ data: { userId: member.id, orderId, href: "/admin/orders", type: "NEW_ORDER", title: "New order received", message: `Order ${order.orderNumber}${stores ? ` · ${stores}` : ""}: ${summary}. ${paymentStatusText(order)}.`.slice(0, 1000) } })
      ]);
      queued += 1;
    } catch (error) {
      // Unique (orderId, userId): another request already queued this staff member. Nothing to do.
      if (!(error instanceof Error && "code" in error && (error as { code?: string }).code === "P2002")) throw error;
    }
  }
  const result = await processStaffOrderNotifications(orderId);
  return { queued, ...result };
}

/** Sends pending/failed staff order emails (all orders when no id: the cron retry). */
export async function processStaffOrderNotifications(orderId?: string) {
  const pending = await prisma.staffOrderNotification.findMany({ where: { ...(orderId ? { orderId } : {}), status: { in: ["PENDING", "FAILED"] }, attempts: { lt: STAFF_ORDER_EMAIL_MAX_ATTEMPTS } }, select: { id: true, orderId: true, userId: true }, take: 200 });
  let sent = 0;
  let failed = 0;
  for (const row of pending) {
    const claimed = await prisma.staffOrderNotification.updateMany({ where: { id: row.id, status: { in: ["PENDING", "FAILED"] } }, data: { status: "SENDING", attempts: { increment: 1 }, lastError: null } });
    if (claimed.count !== 1) continue;
    try {
      const [user, order] = await Promise.all([
        prisma.user.findUnique({ where: { id: row.userId }, select: { email: true, isActive: true, deletedAt: true, role: true } }),
        prisma.order.findUnique({ where: { id: row.orderId }, select: { orderNumber: true, createdAt: true, status: true, paymentStatus: true, paymentMethod: true, items: { select: { productName: true, quantity: true, vendor: { select: { name: true } } }, orderBy: { productName: "asc" } }, shipments: { select: { status: true } } } })
      ]);
      if (!order || !isOrderConfirmedForStaff(order)) {
        await prisma.staffOrderNotification.update({ where: { id: row.id }, data: { status: "SKIPPED", lastError: "Order is no longer confirmed." } });
        continue;
      }
      if (!user?.email || !user.isActive || user.deletedAt || (user.role !== "ADMIN" && user.role !== "SUB_ADMIN")) {
        await prisma.staffOrderNotification.update({ where: { id: row.id }, data: { status: "SKIPPED", lastError: "Staff account is not active." } });
        continue;
      }
      await staffOrderEmailSender.send(user.email, order);
      await prisma.staffOrderNotification.update({ where: { id: row.id }, data: { status: "SENT", sentAt: new Date() } });
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 1000) : "Email failed.";
      await prisma.staffOrderNotification.update({ where: { id: row.id }, data: { status: "FAILED", lastError: message } });
      console.error("Staff order email failed; the order cron will retry.", { orderId: row.orderId });
      failed += 1;
    }
  }
  return { sent, failed };
}

/** Indirection so tests can capture emails instead of using SMTP. */
export const staffOrderEmailSender = { send: (to: string, order: StaffEmailOrder) => sendStaffOrderEmail(to, order) };

type StaffEmailOrder = { orderNumber: string; createdAt: Date; status: string; paymentStatus: string; paymentMethod: string; items: Array<{ productName: string; quantity: number; vendor: { name: string } | null }>; shipments: Array<{ status: string }> };

async function sendStaffOrderEmail(to: string, order: StaffEmailOrder) {
  const baseUrl = process.env.NEXTAUTH_URL;
  if (!baseUrl) throw new Error("NEXTAUTH_URL must be configured to send order emails.");
  const t = await emailTranslator(to);
  const escape = (value: string) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
  const fulfillment = order.shipments.length ? [...new Set(order.shipments.map((shipment) => shipment.status))].join(", ") : t("Not shipped yet");
  const date = `${t.date(order.createdAt, { dateStyle: "medium", timeStyle: "short" })} ${t("(Bangladesh time)")}`;
  const rows = order.items.map((item) => ({ store: item.vendor?.name ?? "—", product: item.productName, quantity: t.num(item.quantity) }));
  const url = new URL("/admin/orders", baseUrl).toString();
  const facts: Array<[string, string]> = [[t("Order Number"), order.orderNumber], [t("Order Date"), date], [t("Payment status"), t(paymentStatusText(order))], [t("Fulfillment status"), fulfillment]];
  const text = [t("A new order has been confirmed on GramerBazaar."), "", ...facts.map(([label, value]) => `${label}: ${value}`), "", ...rows.map((row) => `${row.store} — ${row.product} — ${t("Quantity")}: ${row.quantity}`), "", `${t("Open Admin → Orders")}: ${url}`].join("\n");
  const html = `<div lang="${emailLang(t)}" style="font-family:${emailFont(t)}"><p>${escape(t("A new order has been confirmed on GramerBazaar."))}</p>${facts.map(([label, value]) => `<p style="margin:4px 0"><strong>${escape(label)}:</strong> ${escape(value)}</p>`).join("")}<table cellpadding="6" style="border-collapse:collapse;margin-top:12px"><tr><th align="left">${escape(t("Store"))}</th><th align="left">${escape(t("Product"))}</th><th align="left">${escape(t("Quantity"))}</th></tr>${rows.map((row) => `<tr><td>${escape(row.store)}</td><td>${escape(row.product)}</td><td>${escape(row.quantity)}</td></tr>`).join("")}</table><p><a href="${escape(url)}">${escape(t("Open Admin → Orders"))}</a></p></div>`;
  await sendSmtpEmail({ to, subject: t("New Order {orderNumber} - GramerBazaar", { orderNumber: order.orderNumber }), html, text, transactional: true });
}
