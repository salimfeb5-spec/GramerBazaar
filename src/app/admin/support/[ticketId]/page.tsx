import Link from "next/link";
import { notFound } from "next/navigation";
import { PortalNavigation } from "@/components/PortalNavigation";
import { AdminSupportStatus } from "@/components/AdminSupportStatus";
import { SupportReplyForm } from "@/components/SupportReplyForm";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { categoryLabel, statusLabel } from "@/lib/support-categories";
import { getT } from "@/lib/i18n/server";

export default async function AdminSupportTicketPage({ params }: { params: Promise<{ ticketId: string }> }) {
  const t = await getT();
  const { ticketId } = await params;
  await requireAdmin();
  const ticket = await prisma.supportTicket.findUnique({
    where: { id: ticketId },
    include: {
      messages: { orderBy: { createdAt: "asc" }, select: { id: true, senderRole: true, body: true, attachmentName: true, createdAt: true } },
      user: { select: { role: true } }
    }
  });
  if (!ticket) notFound();
  if (ticket.status === "NEW") {
    await prisma.supportTicket.update({ where: { id: ticket.id }, data: { status: "OPEN" }, select: { id: true } });
    ticket.status = "OPEN";
  }
  await prisma.notification.updateMany({ where: { href: `/admin/support/${ticket.id}`, isRead: false }, data: { isRead: true } });
  const emailLog = await prisma.supportEmailActivity.findMany({ where: { ticketId: ticket.id }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, emailType: true, status: true, error: true, createdAt: true } });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{ticket.ticketNumber}</span>
    <h1>{ticket.subject}</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/support">{t("← All tickets")}</Link></p>
    <p>{ticket.name} ({ticket.email}){ticket.user ? ` · ${ticket.user.role.toLowerCase()} account` : t(" · guest")} · {categoryLabel(ticket.category)} · <span className="support-status">{statusLabel(ticket.status)}</span></p>
    <AdminSupportStatus ticketId={ticket.id} status={ticket.status} />
    <div className="support-thread">{ticket.messages.map((message) => <article className={`support-message ${message.senderRole === "ADMIN" ? "is-staff" : ""}`} key={message.id}>
      <header><strong>{message.senderRole === "ADMIN" ? t("Support") : ticket.name}</strong><span>{t.date(message.createdAt, { dateStyle: "short", timeStyle: "medium" })}</span></header>
      <p>{message.body}</p>
      {message.attachmentName && <p><a href={`/api/support/attachments/${message.id}`}>📎 {message.attachmentName}</a></p>}
    </article>)}</div>
    {ticket.status !== "CLOSED" && <SupportReplyForm ticketId={ticket.id} admin currentStatus={ticket.status} />}
    {emailLog.length > 0 && <section className="portal-card" style={{ marginTop: 14 }}><h2>{t("Email log")}</h2>{emailLog.map((entry) => <p key={entry.id}>{t.date(entry.createdAt, { dateStyle: "short", timeStyle: "medium" })} · {entry.emailType.replaceAll("_", " ")} · {t.status(entry.status)}{entry.error ? ` · ${entry.error}` : ""}</p>)}</section>}
  </main>;
}
