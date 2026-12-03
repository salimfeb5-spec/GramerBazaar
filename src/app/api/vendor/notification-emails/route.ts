import { NextResponse } from "next/server";
import { sendSecurityAlert } from "@/lib/notification-recipients";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { maskEmail, OtpError, sendOtp, verifyOtp } from "@/lib/security-otp";
import { logSecurityEvent, requestContextFrom } from "@/lib/security-audit";

const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("send"), email: z.string().trim().toLowerCase().email().max(254) }).strict(),
  z.object({ action: z.literal("verify"), code: z.string().trim().regex(/^\d{6}$/) }).strict()
]);

async function vendorContext() {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") return null;
  const vendor = await prisma.vendor.findUnique({
    where: { userId: session.user.id },
    select: { id: true, user: { select: { email: true } }, secondaryNotificationEmail: true }
  });
  return vendor ? { userId: session.user.id, vendor } : null;
}

/**
 * Secondary order-notification email (notification only; never a login).
 *   { action: "send", email }  → 6-digit code sent to that address (10 minutes)
 *   { action: "verify", code } → address becomes active and receives all order emails
 */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "vendor-notification-email", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const context = await vendorContext();
  if (!context) return NextResponse.json({ error: "Only signed-in sellers can change notification emails." }, { status: 403 });
  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email address or the 6-digit code." }, { status: 400 });
  const requestContext = requestContextFrom(request.headers);
  try {
    if (parsed.data.action === "send") {
      if (parsed.data.email === context.vendor.user.email?.toLowerCase()) {
        return NextResponse.json({ error: "That is already your primary email. Enter a different address." }, { status: 400 });
      }
      const sent = await sendOtp(context.userId, "SECONDARY_EMAIL", parsed.data.email);
      await logSecurityEvent("SECONDARY_EMAIL_PENDING", { userId: context.userId, context: requestContext, detail: maskEmail(parsed.data.email) });
      return NextResponse.json({ sent: true, sentTo: sent.sentTo });
    }
    const verified = await verifyOtp(context.userId, "SECONDARY_EMAIL", parsed.data.code);
    await prisma.vendor.update({
      where: { id: context.vendor.id },
      data: { secondaryNotificationEmail: verified.target, secondaryNotificationEmailVerifiedAt: new Date() }
    });
    await logSecurityEvent("SECONDARY_EMAIL_VERIFIED", { userId: context.userId, context: requestContext, detail: `${context.vendor.secondaryNotificationEmail ? `${maskEmail(context.vendor.secondaryNotificationEmail)} → ` : ""}${maskEmail(verified.target)}` });
    sendSecurityAlert(context.userId, "Secondary notification email added", `${verified.target} will now also receive your GramerBazaar order and security notifications.`);
    return NextResponse.json({ verified: true, email: verified.target });
  } catch (error) {
    if (error instanceof OtpError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("Secondary notification email update failed.", error);
    return NextResponse.json({ error: "We could not update the notification email. Please try again." }, { status: 500 });
  }
}

/** Remove the secondary notification email. */
export async function DELETE(request: Request) {
  const blocked = await protectMutation(request, { key: "vendor-notification-email", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const context = await vendorContext();
  if (!context) return NextResponse.json({ error: "Only signed-in sellers can change notification emails." }, { status: 403 });
  await prisma.vendor.update({ where: { id: context.vendor.id }, data: { secondaryNotificationEmail: null, secondaryNotificationEmailVerifiedAt: null } });
  await logSecurityEvent("SECONDARY_EMAIL_REMOVED", { userId: context.userId, context: requestContextFrom(request.headers), detail: context.vendor.secondaryNotificationEmail ? maskEmail(context.vendor.secondaryNotificationEmail) : null });
  // Security alert (primary email) so an unexpected removal is noticed.
  if (context.vendor.secondaryNotificationEmail) sendSecurityAlert(context.userId, "Secondary notification email removed", `${maskEmail(context.vendor.secondaryNotificationEmail)} will no longer receive your GramerBazaar order and security notifications.`);
  return NextResponse.json({ removed: true });
}
