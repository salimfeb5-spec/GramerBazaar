import { prisma } from "@/lib/prisma";
import { accountTokenSchema, createAccountToken, hashAccountToken } from "@/lib/account-tokens";

/** One-time sign-in token handed to the browser by /api/vendor/join after it created the account. */
export function createVendorJoinSignInToken(userId: string) {
  return createAccountToken(userId, "VENDOR_JOIN_SIGNIN", undefined, 10 * 60 * 1000);
}

export async function consumeVendorJoinSignInToken(token: string) {
  const parsed = accountTokenSchema.safeParse(token);
  if (!parsed.success) return null;
  const tokenHash = hashAccountToken(parsed.data);
  const stored = await prisma.accountToken.findUnique({ where: { tokenHash }, select: { id: true, userId: true, purpose: true, expiresAt: true } });
  if (!stored || stored.purpose !== "VENDOR_JOIN_SIGNIN" || stored.expiresAt <= new Date()) return null;
  const removed = await prisma.accountToken.deleteMany({ where: { id: stored.id, purpose: "VENDOR_JOIN_SIGNIN", expiresAt: { gt: new Date() } } });
  if (removed.count !== 1) return null;
  const user = await prisma.user.findUnique({ where: { id: stored.userId }, select: { id: true, name: true, email: true, image: true, role: true, isActive: true, emailVerified: true } });
  if (!user || !user.isActive || !user.emailVerified || user.role !== "VENDOR") return null;
  return user;
}
