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

async function accountContext() {
  const session = await auth();
  if (!session?.user?.id || session.user.role === "DISABLED") return null;
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true, email: true, secondaryNotificationEmail: true } });
  return user ? { userId: user.id, user } : null;
}

/**
 * Customer secondary notification email (notification only; never a login). Receives orders,
 * shipping, delivery, refund, return and security emails once verified with a 6-digit code.
 */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "account-notification-email", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const context = await accountContext();
  if (!context) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email address or the 6-digit code." }, { status: 400 });
  const requestContext = requestContextFrom(request.headers);
  try {
    if (parsed.data.action === "send") {
      if (parsed.data.email === context.user.email?.toLowerCase()) return NextResponse.json({ error: "That is already your primary email. Enter a different address." }, { status: 400 });
      const sent = await sendOtp(context.userId, "SECONDARY_EMAIL", parsed.data.email);
      await logSecurityEvent("SECONDARY_EMAIL_PENDING", { userId: context.userId, context: requestContext, detail: maskEmail(parsed.data.email) });
      return NextResponse.json({ sent: true, sentTo: sent.sentTo });
    }
    const verified = await verifyOtp(context.userId, "SECONDARY_EMAIL", parsed.data.code);
    await prisma.user.update({ where: { id: context.userId }, data: { secondaryNotificationEmail: verified.target, secondaryNotificationEmailVerifiedAt: new Date() } });
    await logSecurityEvent("SECONDARY_EMAIL_VERIFIED", { userId: context.userId, context: requestContext, detail: maskEmail(verified.target) });
    sendSecurityAlert(context.userId, "Secondary notification email added", `${verified.target} will now also receive your GramerBazaar order and security notifications.`);
    return NextResponse.json({ verified: true, email: verified.target });
  } catch (error) {
    if (error instanceof OtpError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("Secondary notification email update failed.", error);
    return NextResponse.json({ error: "We could not update the notification email. Please try again." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const blocked = await protectMutation(request, { key: "account-notification-email", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const context = await accountContext();
  if (!context) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  await prisma.user.update({ where: { id: context.userId }, data: { secondaryNotificationEmail: null, secondaryNotificationEmailVerifiedAt: null } });
  await logSecurityEvent("SECONDARY_EMAIL_REMOVED", { userId: context.userId, context: requestContextFrom(request.headers), detail: context.user.secondaryNotificationEmail ? maskEmail(context.user.secondaryNotificationEmail) : null });
  // Security alert (primary email) so an unexpected removal is noticed.
  if (context.user.secondaryNotificationEmail) sendSecurityAlert(context.userId, "Secondary notification email removed", `${maskEmail(context.user.secondaryNotificationEmail)} will no longer receive your GramerBazaar order and security notifications.`);
  return NextResponse.json({ removed: true });
}
