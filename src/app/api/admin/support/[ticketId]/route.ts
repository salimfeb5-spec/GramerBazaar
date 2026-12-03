import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { supportStatuses } from "@/lib/support";
import { isAdminRole } from "@/lib/admin-roles";

export async function PATCH(request: Request, { params }: { params: Promise<{ ticketId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-support-status", limit: 120, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!isAdminRole(session?.user?.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = z.object({ status: z.enum(supportStatuses) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid status." }, { status: 400 });
  const { ticketId } = await params;
  try {
    const ticket = await prisma.supportTicket.update({
      where: { id: ticketId },
      data: { status: parsed.data.status, closedAt: parsed.data.status === "CLOSED" ? new Date() : null },
      select: { id: true, userId: true, ticketNumber: true, subject: true, status: true }
    });
    if (ticket.userId) {
      await prisma.notification.create({
        data: { userId: ticket.userId, type: "SUPPORT_REPLY", href: `/support/${ticket.id}`, title: `Ticket ${ticket.ticketNumber} is ${ticket.status.replaceAll("_", " ").toLowerCase()}`, message: ticket.subject }
      }).catch((error) => console.error("Support status notification failed.", error));
    }
    return NextResponse.json({ status: ticket.status });
  } catch {
    return NextResponse.json({ error: "Ticket not found." }, { status: 404 });
  }
}
