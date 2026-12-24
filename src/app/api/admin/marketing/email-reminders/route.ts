import { NextResponse } from "next/server";
import { z } from "zod";
import { isOwnerRole } from "@/lib/admin-roles";
import { MarketingDeliveryError, sendMarketingEmail } from "@/lib/marketing-resend";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation } from "@/lib/social-admin-api";
import { CUSTOMER_REMINDER_SUBJECT, VENDOR_REMINDER_SUBJECT, buildCustomerReminder, buildVendorReminder, loadEmailReminderSettings, saveEmailReminderSettings } from "@/lib/email-reminders";
import { siteUrl } from "@/lib/seo";
import { emailTranslator } from "@/lib/i18n/email";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("settings"), customerEnabled: z.boolean(), vendorEnabled: z.boolean() }),
  z.object({ action: z.literal("test"), audience: z.enum(["CUSTOMER", "VENDOR"]) })
]);

/** Admin → Marketing → Email Reminders. Master Admin only: switch each audience on/off, send a test to yourself. */
export async function POST(request: Request) {
  const { session, response } = await guardAdminMutation(request, "admin-email-reminders", 30);
  if (response) return response;
  if (!isOwnerRole(session.user.role)) return NextResponse.json({ error: "Only the Master Admin can change email reminders." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const input = parsed.data;
  if (input.action === "settings") {
    await saveEmailReminderSettings(prisma, { customerEnabled: input.customerEnabled, vendorEnabled: input.vendorEnabled });
    return NextResponse.json(await loadEmailReminderSettings(prisma));
  }
  // "Send test to me": only ever the signed-in Master Admin's own address.
  const admin = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true, email: true, name: true } });
  if (!admin?.email) return NextResponse.json({ error: "Your admin account has no email address." }, { status: 409 });
  const t = await emailTranslator(admin.email);
  const message = input.audience === "CUSTOMER"
    ? buildCustomerReminder({ name: admin.name ?? "Admin", userId: admin.id, email: admin.email, products: (await prisma.product.findMany({ where: { status: "ACTIVE", isApproved: true, isActive: true, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 6, select: { name: true, slug: true, price: true } })).map((row) => ({ name: row.name, slug: row.slug, price: Number(row.price) })) }, siteUrl(), t)
    : buildVendorReminder({ name: admin.name ?? "Admin", storeName: "Sample Store", vendorId: "sample", productCount: 0 }, siteUrl(), t);
  const id = `ert_${Date.now()}`;
  try {
    await sendMarketingEmail({ to: admin.email, subject: `[Test] ${input.audience === "CUSTOMER" ? CUSTOMER_REMINDER_SUBJECT : VENDOR_REMINDER_SUBJECT}`, html: message.html, text: message.text, idempotencyKey: `email-reminder-test-${id}`, marketingEmailId: id });
    return NextResponse.json({ sent: admin.email });
  } catch (error) {
    return NextResponse.json({ error: error instanceof MarketingDeliveryError ? error.message : "The test email could not be sent." }, { status: 502 });
  }
}
