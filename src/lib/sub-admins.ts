import { hash } from "bcryptjs";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MAX_SUB_ADMINS } from "@/lib/admin-roles";
import { MARKET_COUNTRY, MARKET_COUNTRY_NAME } from "@/lib/market";
import { accountActionUrl, isEmailDeliveryConfigured, sendAccountEmail } from "@/lib/account-email";
import { createAccountToken } from "@/lib/account-tokens";

// Sub-Admin Management (Master Admin only).
// A Sub-Admin is an admin account (role SUB_ADMIN). Its Store Name becomes a public store listing
// (marketplace-owned: no payouts, no Stripe/PayPal onboarding). The account never gets Seller Studio access.

export const PASSWORD_RULE = "Use at least 10 characters with uppercase, lowercase and a number.";
const passwordSchema = z.string().min(10).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/);

export const createSubAdminSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(254),
  password: passwordSchema,
  storeName: z.string().trim().min(2).max(60)
});

const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

export const subAdminActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), name: createSubAdminSchema.shape.name, email: createSubAdminSchema.shape.email, storeName: createSubAdminSchema.shape.storeName.optional() }),
  z.object({ action: z.literal("suspend") }),
  z.object({ action: z.literal("reactivate") }),
  z.object({ action: z.literal("reset_password"), password: passwordSchema }),
  // Emails the Sub-Admin a one-time reset link (30 minutes). The Master Admin never sees or sets the password.
  z.object({ action: z.literal("send_reset_email") }),
  z.object({ action: z.literal("delete") })
]);

/** Active (not deleted) Sub-Admins count toward the limit. */
export function countSubAdmins(db: Pick<Prisma.TransactionClient, "user"> = prisma) {
  return db.user.count({ where: { role: "SUB_ADMIN", deletedAt: null } });
}

async function audit(db: Prisma.TransactionClient, entry: { actorId: string; targetId: string; targetEmail: string | null; action: string; detail?: Prisma.InputJsonValue }) {
  await db.adminAccountAudit.create({ data: { ...entry, targetRole: "SUB_ADMIN", detail: entry.detail ?? undefined } });
}

export async function createSubAdmin(actorId: string, input: z.infer<typeof createSubAdminSchema>) {
  const passwordHash = await hash(input.password, 12);
  return prisma.$transaction(async (db) => {
    if (await countSubAdmins(db) >= MAX_SUB_ADMINS) return { ok: false as const, status: 409, error: `The limit of ${MAX_SUB_ADMINS} Sub-Admins has been reached. Delete one before adding another.` };
    if (await db.user.findUnique({ where: { email: input.email }, select: { id: true } })) return { ok: false as const, status: 409, error: "An account with this email already exists." };
    if (await db.vendor.findFirst({ where: { name: { equals: input.storeName, mode: "insensitive" } }, select: { id: true } })) return { ok: false as const, status: 409, error: "A store with this name already exists." };
    const user = await db.user.create({
      data: { name: input.name, email: input.email, emailVerified: new Date(), role: "SUB_ADMIN", isSubAdmin: true, passwordHash, marketingEmailsEnabled: false },
      select: { id: true, email: true }
    });
    // Public store listing shown as "Sold by {Store Name}".
    const store = await db.vendor.create({
      data: {
        userId: user.id, name: input.storeName, slug: `${slugify(input.storeName) || "store"}-${user.id.slice(-6)}`,
        isApproved: true, isMarketplaceOwned: true, hideEarningsTab: true, country: MARKET_COUNTRY_NAME, countryCode: MARKET_COUNTRY
      },
      select: { id: true, name: true }
    });
    await audit(db, { actorId, targetId: user.id, targetEmail: user.email, action: "sub_admin_created", detail: { storeName: store.name, vendorId: store.id } });
    return { ok: true as const, userId: user.id };
  });
}

export async function applySubAdminAction(actorId: string, userId: string, input: z.infer<typeof subAdminActionSchema>) {
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, role: true, deletedAt: true, isActive: true, vendor: { select: { id: true } } } });
  // Only Sub-Admin accounts; the Master Admin is never changed here.
  if (!target || target.role !== "SUB_ADMIN") return { ok: false as const, status: 404, error: "Sub-Admin not found." };
  if (target.deletedAt) return { ok: false as const, status: 409, error: "This Sub-Admin was deleted." };
  if (input.action === "send_reset_email") return sendSubAdminResetEmail(actorId, target);
  const newPasswordHash = input.action === "reset_password" ? await hash(input.password, 12) : null;
  const now = new Date();
  const base = { actorId, targetId: userId, targetEmail: target.email };

  return prisma.$transaction(async (db) => {
    switch (input.action) {
      case "edit": {
        // Name, sign-in email and public store name. Changing the email does not sign the Sub-Admin out.
        if (input.email !== target.email && await db.user.findUnique({ where: { email: input.email }, select: { id: true } })) {
          return { ok: false as const, status: 409, error: "An account with this email already exists." };
        }
        if (input.storeName && target.vendor && await db.vendor.findFirst({ where: { name: { equals: input.storeName, mode: "insensitive" }, id: { not: target.vendor.id } }, select: { id: true } })) {
          return { ok: false as const, status: 409, error: "A store with this name already exists." };
        }
        await db.user.update({ where: { id: userId }, data: { name: input.name, email: input.email, emailVerified: now } });
        if (input.storeName && target.vendor) await db.vendor.update({ where: { id: target.vendor.id }, data: { name: input.storeName } });
        await audit(db, { ...base, targetEmail: input.email, action: "sub_admin_updated", detail: { previousEmail: target.email, storeName: input.storeName ?? null } });
        return { ok: true as const, message: "Sub-Admin updated." };
      }
      case "suspend":
      case "reactivate": {
        const isActive = input.action === "reactivate";
        await db.user.update({ where: { id: userId }, data: { isActive } });
        await audit(db, { ...base, action: isActive ? "sub_admin_reactivated" : "sub_admin_suspended" });
        return { ok: true as const, message: isActive ? "Sub-Admin reactivated." : "Sub-Admin suspended. Open sessions end on their next request." };
      }
      case "reset_password":
        // passwordChangedAt signs out every existing session of this account.
        await db.user.update({ where: { id: userId }, data: { passwordHash: newPasswordHash, passwordChangedAt: now } });
        await audit(db, { ...base, action: "sub_admin_password_reset" });
        return { ok: true as const, message: "Password reset. Share the new password with the Sub-Admin." };
      case "delete":
        // Soft delete: sign-in blocked and the slot is freed. The store listing and its products are kept.
        await db.user.update({ where: { id: userId }, data: { isActive: false, deletedAt: now, deletedById: actorId } });
        await audit(db, { ...base, action: "sub_admin_deleted" });
        return { ok: true as const, message: "Sub-Admin deleted. Sign-in is blocked." };
    }
  });
}

/** Secure reset for a Sub-Admin: a one-time link to their own email. No password is shown, set or stored by the Master Admin. */
async function sendSubAdminResetEmail(actorId: string, target: { id: string; email: string | null; isActive: boolean }) {
  if (!target.email) return { ok: false as const, status: 409, error: "This Sub-Admin has no email address." };
  if (!target.isActive) return { ok: false as const, status: 409, error: "Reactivate this Sub-Admin before sending a reset email." };
  if (!isEmailDeliveryConfigured()) return { ok: false as const, status: 503, error: "Email delivery is not configured." };
  const token = await createAccountToken(target.id, "PASSWORD_RESET");
  try {
    await sendAccountEmail(target.email, "Reset your GramerBazaar password", accountActionUrl("/reset-password", token), "The GramerBazaar Master Admin sent you a link to set a new password for your Sub-Admin account.");
  } catch (error) {
    await prisma.accountToken.deleteMany({ where: { userId: target.id, purpose: "PASSWORD_RESET" } });
    console.error("Sub-Admin reset email failed.", error instanceof Error ? error.message : "unknown error");
    return { ok: false as const, status: 502, error: "The reset email could not be sent. Try again later." };
  }
  await audit(prisma, { actorId, targetId: target.id, targetEmail: target.email, action: "sub_admin_reset_email_sent" });
  return { ok: true as const, message: "Reset link sent to the Sub-Admin's email. It expires in 30 minutes." };
}
