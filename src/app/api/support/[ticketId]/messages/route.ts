import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { emailCustomerReply, notifyAdminsOfTicket, readSupportAttachment, supportStatuses } from "@/lib/support";
import { isAdminRole } from "@/lib/admin-roles";

const replySchema = z.object({
  body: z.string().trim().min(1, "Write a reply.").max(5000),
  status: z.enum(supportStatuses).optional()
});

export async function POST(request: Request, { params }: { params: Promise<{ ticketId: string }> }) {
  const blocked = await protectMutation(request, { key: "support-ticket-reply", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to reply." }, { status: 401 });
  const { ticketId } = await params;
  const isAdmin = isAdminRole(session.user.role);
  const ticket = await prisma.supportTicket.findUnique({ where: { id: ticketId }, select: { id: true, ticketNumber: true, userId: true, name: true, email: true, subject: true, status: true } });
  if (!ticket || (!isAdmin && ticket.userId !== session.user.id)) return NextResponse.json({ error: "Ticket not found." }, { status: 404 });
  if (!isAdmin && ticket.status === "CLOSED") return NextResponse.json({ error: "This ticket is closed. Open a new request from Help & Contact." }, { status: 409 });
  const formData = await request.formData().catch(() => null);
  if (!formData) return NextResponse.json({ error: "Submit the reply form." }, { status: 400 });
  const parsed = replySchema.safeParse({ body: formData.get("body"), status: formData.get("status") || undefined });
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check your reply." }, { status: 400 });
  const attached = await readSupportAttachment(formData.get("attachment"));
  if ("error" in attached) return NextResponse.json({ error: attached.error }, { status: 400 });
  const nextStatus = isAdmin ? (parsed.data.status ?? (ticket.status === "NEW" ? "OPEN" : ticket.status)) : (["WAITING_CUSTOMER", "RESOLVED"].includes(ticket.status) ? "OPEN" : ticket.status);
  try {
    const updated = await prisma.$transaction(async (transaction) => {
      await transaction.supportMessage.create({
        data: {
          ticketId,
          senderId: session.user.id,
          // Replies from either admin are shown to the customer as "Support".
          senderRole: isAdmin ? "ADMIN" : session.user.role ?? "CUSTOMER",
          body: parsed.data.body,
          ...(attached.attachment ? { attachmentName: attached.attachment.name, attachmentType: attached.attachment.type, attachmentData: attached.attachment.data } : {})
        }
      });
      return transaction.supportTicket.update({
        where: { id: ticketId },
        data: { status: nextStatus, lastMessageAt: new Date(), closedAt: nextStatus === "CLOSED" ? new Date() : null },
        select: { id: true, ticketNumber: true, userId: true, email: true, subject: true, status: true }
      });
    });
    if (isAdmin) {
      if (updated.userId) {
        await prisma.notification.create({
          data: { userId: updated.userId, type: "SUPPORT_REPLY", href: `/support/${updated.id}`, title: `Support replied to ${updated.ticketNumber}`, message: updated.subject }
        }).catch((error) => console.error("Support reply notification failed.", error));
      }
      await emailCustomerReply(updated, parsed.data.body).catch((error) => console.error("Support reply email failed.", error));
    } else {
      await notifyAdminsOfTicket(ticket, true).catch((error) => console.error("Support admin notification failed.", error));
    }
    return NextResponse.json({ status: updated.status }, { status: 201 });
  } catch (error) {
    console.error("Support reply failed.", error);
    return NextResponse.json({ error: "We could not send your reply." }, { status: 500 });
  }
}
