import { hash } from "bcryptjs";
import { sendSecurityAlert } from "@/lib/notification-recipients";
import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { hashAccountToken } from "@/lib/account-tokens";
import { prisma } from "@/lib/prisma";
import { logSecurityEvent, requestContextFrom } from "@/lib/security-audit";

const resetSchema = z.object({
  token: z.string().min(32).max(64).regex(/^[A-Za-z0-9_-]+$/),
  password: z.string().min(10).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/)
});

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "reset-password", limit: 10, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = resetSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Use a password with at least 10 characters, including uppercase, lowercase, and a number." }, { status: 400 });

  try {
    const tokenHash = hashAccountToken(parsed.data.token);
    const passwordHash = await hash(parsed.data.password, 12);
    const reset = await prisma.$transaction(async (transaction) => {
      const stored = await transaction.accountToken.findUnique({
        where: { tokenHash },
        select: { id: true, userId: true, purpose: true, expiresAt: true }
      });
      if (!stored || stored.purpose !== "PASSWORD_RESET" || stored.expiresAt <= new Date()) return null;
      const removed = await transaction.accountToken.deleteMany({
        where: { id: stored.id, purpose: "PASSWORD_RESET", expiresAt: { gt: new Date() } }
      });
      if (removed.count !== 1) return null;
      const account = await transaction.user.findUnique({ where: { id: stored.userId }, select: { isGuest: true, emailVerified: true } });
      await transaction.user.update({
        where: { id: stored.userId },
        data: {
          passwordHash, passwordChangedAt: new Date(),
          // Guest checkout → account: the emailed link proves the email, so the account is verified
          // and every past guest order (same user) appears under Orders.
          ...(account?.isGuest ? { isGuest: false, emailVerified: account.emailVerified ?? new Date() } : {})
        },
        select: { id: true }
      });
      await transaction.accountToken.deleteMany({ where: { userId: stored.userId } });
      // A reset may follow a compromise: end every signed-in session (incl. remembered devices).
      await transaction.userSession.updateMany({ where: { userId: stored.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      return { userId: stored.userId, guestConverted: account?.isGuest === true };
    });
    if (reset) {
      await logSecurityEvent("PASSWORD_CHANGED", { userId: reset.userId, context: requestContextFrom(request.headers), detail: reset.guestConverted ? "Guest checkout customer created an account (password set by email link)." : "Password reset by email link; all sessions signed out." });
      if (reset.guestConverted) sendSecurityAlert(reset.userId, "Your account was created", "A password was set for your GramerBazaar account. Your guest orders are now in your account.");
      else sendSecurityAlert(reset.userId, "Your password was reset", "The password for your GramerBazaar account was reset and every device was signed out.");
    }
    if (!reset) return NextResponse.json({ error: "That password reset link is invalid or has expired." }, { status: 400 });
    return NextResponse.json({ reset: true });
  } catch (error) {
    console.error("Password reset failed.", error);
    return NextResponse.json({ error: "We could not reset your password. Please try again." }, { status: 500 });
  }
}
