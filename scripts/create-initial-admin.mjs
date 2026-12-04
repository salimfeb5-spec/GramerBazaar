/**
 * Creates the first GramerBazaar Master Admin (role ADMIN) if none exists.
 *
 *   npm run admin:create -- owner@example.com "Owner Name"
 *
 * Uses DATABASE_URL from .env (the GramerBazaar Neon database; guard-database.mjs runs first and
 * refuses the myUSAbazaar database). Prints a random temporary password ONCE — sign in at
 * /admin/login and change it in Settings → Security. Does nothing if a Master Admin already exists.
 */
import { randomBytes, randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const email = (process.argv[2] ?? process.env.INITIAL_ADMIN_EMAIL ?? "").trim().toLowerCase();
const name = (process.argv[3] ?? "GramerBazaar Admin").trim();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Usage: npm run admin:create -- owner@example.com \"Owner Name\"");
  process.exit(1);
}

function temporaryPassword() {
  const pick = (chars) => chars[randomInt(chars.length)];
  const body = randomBytes(18).toString("base64url").replace(/[-_]/g, "");
  const chars = [...body.slice(0, 15), pick("ABCDEFGHJKLMNPQRSTUVWXYZ"), pick("abcdefghijkmnopqrstuvwxyz"), pick("23456789")];
  for (let i = chars.length - 1; i > 0; i -= 1) { const j = randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}

const prisma = new PrismaClient();
try {
  const admins = await prisma.user.count({ where: { role: "ADMIN", deletedAt: null, isActive: true } });
  if (admins > 0) {
    console.log("A Master Admin already exists. Nothing was changed. Sign in at /admin/login.");
    process.exit(0);
  }
  const password = temporaryPassword();
  const passwordHash = await bcrypt.hash(password, 12);
  const now = new Date();
  const data = { name, role: "ADMIN", isSubAdmin: false, isActive: true, emailVerified: now, passwordHash, passwordChangedAt: now, deletedAt: null, isGuest: false, marketingEmailsEnabled: false };
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  const user = existing
    ? await prisma.user.update({ where: { id: existing.id }, data, select: { id: true } })
    : await prisma.user.create({ data: { ...data, email }, select: { id: true } });
  await prisma.adminAccountAudit.create({ data: { actorId: user.id, targetId: user.id, targetEmail: email, targetRole: "ADMIN", action: "master_admin_created", detail: { via: "cli" } } });
  console.log("Master Admin created.");
  console.log(`  Email:              ${email}`);
  console.log(`  Temporary password: ${password}`);
  console.log("Sign in at /admin/login and change the password in Settings → Security.");
} finally {
  await prisma.$disconnect();
}
