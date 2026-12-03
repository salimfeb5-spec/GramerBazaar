import { compare, hash } from "bcryptjs";
import { sendSecurityAlert } from "@/lib/notification-recipients";
import { logSecurityEvent, requestContextFrom } from "@/lib/security-audit";
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(10).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/)
});

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "account-profile-password", limit: 5, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to change your password." }, { status: 401 });
  const parsed = passwordSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Use a password of at least 10 characters with lowercase, uppercase, and numeric characters." }, { status: 400 });

  try {
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, role: true, passwordHash: true }
    });
    if (!user || (user.role !== "CUSTOMER" && user.role !== "VENDOR" && user.role !== "AFFILIATE")) {
      return NextResponse.json({ error: "Only customer, vendor and affiliate accounts can change a password here." }, { status: 403 });
    }
    if (!user.passwordHash || !(await compare(parsed.data.currentPassword, user.passwordHash))) {
      return NextResponse.json({ error: "Your current password is incorrect." }, { status: 400 });
    }
    const passwordHash = await hash(parsed.data.newPassword, 12);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
    // Payout-area trusted devices stop working automatically (password fingerprint changed).
    await logSecurityEvent("PASSWORD_CHANGED", { userId: user.id, context: requestContextFrom(request.headers), detail: "Password changed in profile settings." });
    sendSecurityAlert(user.id, "Your password was changed", "The password for your GramerBazaar account was just changed.");
    return NextResponse.json({ updated: true });
  } catch (error) {
    console.error("Profile password change failed.", error);
    return NextResponse.json({ error: "We could not change your password. Please try again." }, { status: 500 });
  }
}
