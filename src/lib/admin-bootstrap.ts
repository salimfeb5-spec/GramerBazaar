import { createHash, timingSafeEqual } from "node:crypto";
import { hash } from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

// First Master Admin (owner account).
//
// Two secure ways to create it, both refuse once any active Master Admin exists:
//   1. Web: /admin/setup, unlocked only when ADMIN_SETUP_TOKEN is set in Vercel and the visitor enters it.
//   2. Command line: `npm run admin:create -- owner@example.com` (scripts/create-initial-admin.mjs)
//      creates the Master Admin with a random temporary password printed once in the terminal.
// Remove ADMIN_SETUP_TOKEN after setup; the page stays locked anyway once a Master Admin exists.

export const ADMIN_PASSWORD_RULE = "Use at least 12 characters with uppercase, lowercase and a number.";

export const firstAdminSchema = z.object({
  token: z.string().min(1).max(256),
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(12).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/)
});

/** True when an active (not deleted, not suspended) Master Admin exists. */
export async function hasMasterAdmin() {
  return (await prisma.user.count({ where: { role: "ADMIN", deletedAt: null, isActive: true } })) > 0;
}

export function setupTokenConfigured(env: NodeJS.ProcessEnv = process.env) {
  return (env.ADMIN_SETUP_TOKEN?.trim().length ?? 0) >= 24;
}

/** Constant-time comparison against ADMIN_SETUP_TOKEN (at least 24 characters, otherwise setup stays locked). */
export function setupTokenMatches(candidate: string, env: NodeJS.ProcessEnv = process.env) {
  const expected = env.ADMIN_SETUP_TOKEN?.trim();
  if (!expected || expected.length < 24) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(candidate.trim()), digest(expected));
}

export type FirstAdminResult = { ok: true; userId: string } | { ok: false; status: number; error: string };

export async function createFirstAdmin(input: Omit<z.infer<typeof firstAdminSchema>, "token">): Promise<FirstAdminResult> {
  const passwordHash = await hash(input.password, 12);
  return prisma.$transaction(async (db) => {
    // Re-checked inside the transaction so two simultaneous submissions cannot both succeed.
    if (await db.user.count({ where: { role: "ADMIN", deletedAt: null, isActive: true } })) {
      return { ok: false as const, status: 409, error: "A Master Admin already exists. Sign in at /admin/login." };
    }
    const existing = await db.user.findUnique({ where: { email: input.email }, select: { id: true } });
    const data = { name: input.name, role: "ADMIN" as const, isSubAdmin: false, isActive: true, emailVerified: new Date(), passwordHash, passwordChangedAt: new Date(), deletedAt: null, isGuest: false, marketingEmailsEnabled: false };
    const user = existing
      ? await db.user.update({ where: { id: existing.id }, data, select: { id: true } })
      : await db.user.create({ data: { ...data, email: input.email }, select: { id: true } });
    await db.adminAccountAudit.create({ data: { actorId: user.id, targetId: user.id, targetEmail: input.email, targetRole: "ADMIN", action: "master_admin_created", detail: { via: "setup" } } });
    return { ok: true as const, userId: user.id };
  });
}
