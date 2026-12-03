import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ensureVendorRole } from "@/lib/vendor-onboarding";
import { isAdminRole, isOwnerRole } from "@/lib/admin-roles";

export async function requireVendor() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=/vendor");
  if (isAdminRole(session.user.role) || session.user.role === "AFFILIATE") redirect("/account");
  const vendor = await prisma.vendor.findUnique({ where: { userId: session.user.id } });
  // No seller profile yet: the one-time application lives on /vendor.
  if (!vendor) redirect("/vendor");
  // Seller profile exists but the role was never upgraded: repair instead of bouncing to /account.
  if (session.user.role !== "VENDOR") await ensureVendorRole(session.user.id, session.user.role);
  return { session, vendor };
}

/** Admin page guard. `owner: true` = Master Admin only; a Sub-Admin is sent back to /admin. */
export async function requireAdmin(options: { owner?: boolean } = {}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/admin/login");
  if (!isAdminRole(session.user.role)) redirect("/account");
  if (options.owner && !isOwnerRole(session.user.role)) redirect("/admin");
  return session;
}
