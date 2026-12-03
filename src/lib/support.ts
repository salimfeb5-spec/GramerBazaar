import { randomInt } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { categoryLabel, statusLabel } from "@/lib/support-categories";
import { isUploadedFile } from "@/lib/uploaded-media";
import { isEmailDeliveryConfigured, sendSupportReplyEmail, sendSupportTicketAdminEmail } from "@/lib/account-email";
import { ADMIN_ROLES } from "@/lib/admin-roles";

export { supportCategories, supportStatuses, categoryLabel, statusLabel } from "@/lib/support-categories";
export type { SupportStatusValue } from "@/lib/support-categories";

export const maxSupportAttachmentBytes = 5 * 1024 * 1024;
export const allowedSupportAttachmentTypes: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  pdf: "application/pdf",
  txt: "text/plain"
};

export function newTicketNumber() {
  const date = new Date().toISOString().slice(2, 10).replaceAll("-", "");
  return `TKT-${date}-${randomInt(100000, 999999)}`;
}

async function logSupportEmail(ticketId: string, emailType: string, recipient: string, send: () => Promise<void>) {
  const activity = await prisma.supportEmailActivity.create({ data: { ticketId, emailType, recipient, status: "PROCESSING" }, select: { id: true } });
  try {
    if (!isEmailDeliveryConfigured()) throw new Error("Email delivery is not configured.");
    await send();
    await prisma.supportEmailActivity.update({ where: { id: activity.id }, data: { status: "SENT", completedAt: new Date() } });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 1000) : "Unknown email delivery error.";
    await prisma.supportEmailActivity.update({ where: { id: activity.id }, data: { status: "FAILED", error: message, completedAt: new Date() } });
    console.error("Support email failed.", { ticketId, emailType, error: message });
  }
}

export async function emailAdminsAboutTicket(ticket: { id: string; ticketNumber: string; name: string; email: string; category: string; subject: string; createdAt: Date }, message: string) {
  const admins = await prisma.user.findMany({ where: { role: { in: [...ADMIN_ROLES] }, isActive: true }, select: { email: true } });
  const recipients = admins.map((admin) => admin.email).filter((email): email is string => Boolean(email));
  if (!recipients.length) return;
  await logSupportEmail(ticket.id, "SUPPORT_TICKET_ADMIN", recipients.join(", "), () => sendSupportTicketAdminEmail({
    to: recipients,
    ticketId: ticket.id,
    ticketNumber: ticket.ticketNumber,
    name: ticket.name,
    email: ticket.email,
    category: categoryLabel(ticket.category),
    subject: ticket.subject,
    message,
    createdAt: ticket.createdAt
  }));
}

export async function emailCustomerReply(ticket: { id: string; ticketNumber: string; email: string; subject: string; status: string }, message: string) {
  await logSupportEmail(ticket.id, "SUPPORT_REPLY_CUSTOMER", ticket.email, () => sendSupportReplyEmail({
    to: ticket.email,
    ticketId: ticket.id,
    ticketNumber: ticket.ticketNumber,
    subject: ticket.subject,
    status: statusLabel(ticket.status),
    message
  }));
}

export async function notifyAdminsOfTicket(ticket: { id: string; ticketNumber: string; subject: string; name: string }, reply = false) {
  const admins = await prisma.user.findMany({ where: { role: { in: [...ADMIN_ROLES] }, isActive: true }, select: { id: true } });
  if (!admins.length) return;
  await prisma.notification.createMany({
    data: admins.map(({ id }) => ({
      userId: id,
      type: "SUPPORT_TICKET" as const,
      href: `/admin/support/${ticket.id}`,
      title: reply ? `Customer replied to ${ticket.ticketNumber}` : `New support ticket ${ticket.ticketNumber}`,
      message: `${ticket.name}: ${ticket.subject}`
    }))
  });
}

export async function readSupportAttachment(entry: FormDataEntryValue | null) {
  if (!isUploadedFile(entry)) return { attachment: null as null | { name: string; type: string; data: Uint8Array<ArrayBuffer> } };
  if (entry.size > maxSupportAttachmentBytes) return { error: "Attachments must be 5 MB or smaller." };
  const extension = entry.name.split(".").pop()?.toLowerCase() ?? "";
  const expected = allowedSupportAttachmentTypes[extension];
  if (!expected || (entry.type && entry.type !== expected)) return { error: "Attach a PNG, JPG, WEBP, PDF, or TXT file." };
  const data = new Uint8Array(await entry.arrayBuffer());
  return { attachment: { name: entry.name.replace(/[^\w.\- ]/g, "_").slice(0, 120), type: expected, data } };
}