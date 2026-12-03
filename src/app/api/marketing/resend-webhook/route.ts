import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isResendMarketingEventType, parseResendMarketingEvent, verifyResendWebhook } from "@/lib/marketing-resend-webhook";
import { recordTrackedEmailEvent } from "@/lib/email-tracking";

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    console.error("Resend marketing webhook is not configured.");
    return NextResponse.json({ error: "Webhook is not configured." }, { status: 503 });
  }
  const payload = await request.text();
  let verified: unknown;
  try {
    verified = verifyResendWebhook(payload, request.headers, secret);
  } catch {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }
  const parsed = parseResendMarketingEvent(verified);
  if (!parsed.success) {
    if (isResendMarketingEventType(verified)) {
      console.error("Resend marketing webhook contained an invalid event.");
      return NextResponse.json({ error: "Invalid event." }, { status: 400 });
    }
    return NextResponse.json({ ignored: true });
  }

  const event = parsed.data;
  const eventId = request.headers.get("svix-id")!;
  // Vendor engagement (ve_…) and review request (rr_…) emails are tracked in their own tables.
  const tracked = event.data.tags?.marketing_email_id;
  if (tracked && /^(ve|rr)_/.test(tracked)) {
    try {
      await recordTrackedEmailEvent(tracked, event.type, new Date(event.created_at));
      return NextResponse.json({ received: true });
    } catch (error) {
      console.error("Tracked email webhook processing failed.", error);
      return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
    }
  }
  try {
    await prisma.$transaction(async (transaction) => {
      const email = event.data.tags?.marketing_email_id
        ? await transaction.marketingEmail.findUnique({ where: { id: event.data.tags.marketing_email_id } })
        : await transaction.marketingEmail.findUnique({ where: { providerEmailId: event.data.email_id } });
      if (!email) {
        if (event.data.tags?.marketing_email_id) throw new Error("Tagged marketing email not found.");
        return;
      }
      if (email.providerEmailId && email.providerEmailId !== event.data.email_id) throw new Error("Resend email ID does not match marketing email.");
      const linked = await transaction.marketingEmail.updateMany({
        where: { id: email.id, OR: [{ providerEmailId: null }, { providerEmailId: event.data.email_id }] },
        data: { providerEmailId: event.data.email_id }
      });
      if (!linked.count) throw new Error("Resend email ID changed while processing webhook.");
      const inserted = await transaction.marketingEmailEvent.createMany({
        data: [{ id: eventId, marketingEmailId: email.id, type: event.type, occurredAt: new Date(event.created_at) }],
        skipDuplicates: true
      });
      if (inserted.count && (event.type === "email.bounced" || event.type === "email.complained")) {
        const updated = await transaction.user.updateMany({
          where: { id: email.userId, email: email.recipientEmail, role: "CUSTOMER", marketingEmailsEnabled: true },
          data: { marketingEmailsEnabled: false }
        });
        if (updated.count) await transaction.marketingPreferenceEvent.create({
          data: { userId: email.userId, enabled: false, source: event.type === "email.bounced" ? "RESEND_BOUNCE" : "RESEND_COMPLAINT" }
        });
      }
    });
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Resend marketing webhook processing failed.", error);
    return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
  }
}
