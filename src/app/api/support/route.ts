import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { emailAdminsAboutTicket, newTicketNumber, notifyAdminsOfTicket, readSupportAttachment, supportCategories } from "@/lib/support";

const ticketSchema = z.object({
  name: z.string().trim().min(2, "Enter your name.").max(100),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(200),
  category: z.enum(supportCategories.map(([value]) => value) as [string, ...string[]], "Choose a category."),
  subject: z.string().trim().min(3, "Enter a subject (at least 3 characters).").max(150),
  message: z.string().trim().min(10, "Enter a message (at least 10 characters).").max(5000)
});

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "support-ticket-create", limit: 10, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const formData = await request.formData().catch(() => null);
  if (!formData) return NextResponse.json({ error: "Submit the support form." }, { status: 400 });
  const parsed = ticketSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    category: formData.get("category"),
    subject: formData.get("subject"),
    message: formData.get("message")
  });
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form and try again.", field: parsed.error.issues[0]?.path[0] }, { status: 400 });
  const attached = await readSupportAttachment(formData.get("attachment"));
  if ("error" in attached) return NextResponse.json({ error: attached.error, field: "attachment" }, { status: 400 });
  const session = await auth();
  const userId = session?.user?.id ?? null;
  try {
    const ticket = await prisma.supportTicket.create({
      data: {
        ticketNumber: newTicketNumber(),
        userId,
        name: parsed.data.name,
        email: parsed.data.email,
        category: parsed.data.category as (typeof supportCategories)[number][0],
        subject: parsed.data.subject,
        messages: {
          create: {
            senderId: userId,
            senderRole: session?.user?.role ?? "GUEST",
            body: parsed.data.message,
            ...(attached.attachment ? { attachmentName: attached.attachment.name, attachmentType: attached.attachment.type, attachmentData: attached.attachment.data } : {})
          }
        }
      },
      select: { id: true, ticketNumber: true, name: true, email: true, category: true, subject: true, createdAt: true }
    });
    await notifyAdminsOfTicket(ticket).catch((error) => console.error("Support admin notification failed.", error));
    await emailAdminsAboutTicket(ticket, parsed.data.message).catch((error) => console.error("Support admin email failed.", error));
    return NextResponse.json({ id: ticket.id, ticketNumber: ticket.ticketNumber, signedIn: Boolean(userId) }, { status: 201 });
  } catch (error) {
    console.error("Support ticket creation failed.", error);
    return NextResponse.json({ error: "We could not submit your request. Please try again." }, { status: 500 });
  }
}
