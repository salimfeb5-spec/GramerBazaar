import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminRole } from "@/lib/admin-roles";

export async function GET(_request: Request, { params }: { params: Promise<{ messageId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const { messageId } = await params;
  const message = await prisma.supportMessage.findUnique({
    where: { id: messageId },
    select: { attachmentData: true, attachmentType: true, attachmentName: true, ticket: { select: { userId: true } } }
  });
  if (!message?.attachmentData || (!isAdminRole(session.user.role) && message.ticket.userId !== session.user.id)) {
    return NextResponse.json({ error: "Attachment not found." }, { status: 404 });
  }
  const name = (message.attachmentName ?? "attachment").replace(/"/g, "");
  return new Response(Buffer.from(message.attachmentData), {
    headers: {
      "Content-Type": message.attachmentType ?? "application/octet-stream",
      "Content-Disposition": `attachment; filename="${name}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store"
    }
  });
}
