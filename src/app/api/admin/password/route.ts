import { compare, hash } from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isAdminRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { adminPasswordProblem } from "@/lib/password-strength";
import { logSecurityEvent, requestContextFrom } from "@/lib/security-audit";
import { sendSecurityAlert } from "@/lib/notification-recipients";

const schema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(1).max(128),
  confirmPassword: z.string().min(1).max(128)
}).strict();

/**
 * Security → Change Password (Admin and Sub-Admin). Verifies the current password, hashes the new one
 * with bcrypt (cost 12) and sets passwordChangedAt, which signs out every session of this account.
 */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-password", limit: 5, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Fill in all three password fields." }, { status: 400 });
  const { currentPassword, newPassword, confirmPassword } = parsed.data;
  if (newPassword !== confirmPassword) return NextResponse.json({ error: "The new passwords do not match." }, { status: 400 });
  if (newPassword === currentPassword) return NextResponse.json({ error: "Choose a new password that is different from the current one." }, { status: 400 });
  try {
    const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true, role: true, email: true, name: true, passwordHash: true } });
    if (!user || !isAdminRole(user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
    if (!user.passwordHash || !(await compare(currentPassword, user.passwordHash))) {
      return NextResponse.json({ error: "Your current password is incorrect." }, { status: 400 });
    }
    const problem = adminPasswordProblem(newPassword, { email: user.email, name: user.name });
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    const passwordHash = await hash(newPassword, 12);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash, passwordChangedAt: new Date() } });
    await logSecurityEvent("PASSWORD_CHANGED", { userId: user.id, context: requestContextFrom(request.headers), detail: "Admin password changed (Security → Change Password)." });
    sendSecurityAlert(user.id, "Your password was changed", "The password for your GramerBazaar admin account was just changed. If this wasn't you, contact the Master Admin straight away.");
    return NextResponse.json({ updated: true, signInAgain: true });
  } catch (error) {
    console.error("Admin password change failed.", error);
    return NextResponse.json({ error: "We could not change your password. Please try again." }, { status: 500 });
  }
}
