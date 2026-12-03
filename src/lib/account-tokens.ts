import { createHash, randomBytes } from "node:crypto";
import type { AccountTokenPurpose } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { z } from "zod";

export const accountTokenSchema = z.string().min(32).max(64).regex(/^[A-Za-z0-9_-]+$/);

/** Default lifetime 30 minutes; guest "create your password" links use a longer one. */
export async function createAccountToken(userId: string, purpose: AccountTokenPurpose, pendingEmail?: string, ttlMs = 30 * 60 * 1000) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + ttlMs);

  await prisma.$transaction([
    prisma.accountToken.deleteMany({ where: { userId, purpose } }),
    prisma.accountToken.create({ data: { userId, tokenHash, purpose, pendingEmail, expiresAt } })
  ]);
  return token;
}

export function hashAccountToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function verifyEmailToken(token: string) {
  const parsed = accountTokenSchema.safeParse(token);
  if (!parsed.success) return null;

  return prisma.$transaction(async (transaction) => {
    const stored = await transaction.accountToken.findUnique({
      where: { tokenHash: hashAccountToken(parsed.data) },
      select: { id: true, userId: true, purpose: true, pendingEmail: true, expiresAt: true }
    });
    if (!stored || stored.purpose !== "EMAIL_VERIFICATION" || stored.expiresAt <= new Date()) return null;
    const user = await transaction.user.findUnique({
      where: { id: stored.userId },
      select: { id: true, name: true, email: true, image: true, role: true, isActive: true, emailVerified: true }
    });
    if (!user?.email || !user.isActive || (stored.pendingEmail && stored.pendingEmail !== user.email)) return null;
    const removed = await transaction.accountToken.deleteMany({
      where: { id: stored.id, purpose: "EMAIL_VERIFICATION", expiresAt: { gt: new Date() } }
    });
    if (removed.count !== 1) return null;
    await transaction.user.update({ where: { id: user.id }, data: { emailVerified: new Date() } });
    return user;
  });
}
