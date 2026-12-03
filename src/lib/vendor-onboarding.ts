import { prisma } from "@/lib/prisma";

/**
 * Single source of truth for where "Sell on GramerBazaar" sends someone.
 *
 *  - signed out                         → /login?callbackUrl=/sell  (sign in, then come back here)
 *  - admin                              → /admin
 *  - affiliate                          → /vendor           (explains affiliates cannot sell)
 *  - signed in, no seller profile       → /vendor           (one-time vendor information form)
 *  - seller profile completed           → /vendor/products/new  (Add Product, every time)
 *
 * "Vendor profile completed" = a Vendor row exists for the user (Vendor.userId is @unique).
 * If a Vendor row exists but User.role was never switched to VENDOR (old data / interrupted
 * upgrade), the role is repaired here so the seller is never sent back through onboarding.
 */
export type SellDestination = "/login?callbackUrl=/sell" | "/admin" | "/vendor" | "/vendor/products/new";

export async function ensureVendorRole(userId: string, role: string | undefined) {
  if (role !== "CUSTOMER" && role !== "VENDOR") return;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (user?.role === "CUSTOMER") await prisma.user.update({ where: { id: userId }, data: { role: "VENDOR" } });
}

export async function resolveSellDestination(userId: string | undefined | null, role: string | undefined | null): Promise<SellDestination> {
  if (!userId) return "/login?callbackUrl=/sell";
  if (role === "ADMIN" || role === "SUB_ADMIN") return "/admin";
  if (role === "AFFILIATE" || role === "DISABLED") return "/vendor";
  const vendor = await prisma.vendor.findUnique({ where: { userId }, select: { id: true } });
  if (!vendor) return "/vendor";
  await ensureVendorRole(userId, role ?? undefined);
  return "/vendor/products/new";
}
