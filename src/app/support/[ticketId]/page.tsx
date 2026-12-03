import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SupportReplyForm } from "@/components/SupportReplyForm";
import { categoryLabel, statusLabel } from "@/lib/support-categories";
import { getT } from "@/lib/i18n/server";

export default async function SupportTicketPage({ params }: { params: Promise<{ ticketId: string }> }) {
  const t = await getT();
  const { ticketId } = await params;
  const session = await auth();
  if (!session?.user?.id) redirect(`/login?callbackUrl=/support/${ticketId}`);
  const ticket = await prisma.supportTicket.findFirst({
    where: { id: ticketId, userId: session.user.id },
    include: { messages: { orderBy: { createdAt: "asc" }, select: { id: true, senderRole: true, body: true, attachmentName: true, createdAt: true } } }
  });
  if (!ticket) notFound();
  await prisma.notification.updateMany({ where: { userId: session.user.id, href: `/support/${ticket.id}`, isRead: false }, data: { isRead: true } });
  return <main className="subpage">
    <p><Link href="/support">{t("← My tickets")}</Link></p>
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{ticket.ticketNumber}</span>
    <h1>{ticket.subject}</h1>
    <p>{categoryLabel(ticket.category)} · <span className="support-status">{statusLabel(ticket.status)}</span></p>
    <div className="support-thread">{ticket.messages.map((message) => <article className={`support-message ${message.senderRole === "ADMIN" ? "is-staff" : ""}`} key={message.id}>
      <header><strong>{message.senderRole === "ADMIN" ? t("GramerBazaar Support") : t("You")}</strong><span>{t.date(message.createdAt, { dateStyle: "short", timeStyle: "medium" })}</span></header>
      <p>{message.body}</p>
      {message.attachmentName && <p><a href={`/api/support/attachments/${message.id}`}>📎 {message.attachmentName}</a></p>}
    </article>)}</div>
    {ticket.status === "CLOSED" ? <div className="notice">{t("This ticket is closed.")}{" "}<Link href="/help">{t("Start a new request")}</Link>{" "}{t("if you need more help.")}</div> : <SupportReplyForm ticketId={ticket.id} />}
  </main>;
}
