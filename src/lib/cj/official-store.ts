import type { PrismaClient } from "@prisma/client";

export const OFFICIAL_STORE_NAME = "GramerBazaar Official Store";
export const OFFICIAL_STORE_SLUG = "gramerbazaar-official-store";

/**
 * Ensures the "GramerBazaar Official Store" vendor exists (owned by an internal user that has no
 * password, so it cannot sign in) and is recorded on the CJ connection. Idempotent and race-safe.
 * The vendor is marketplace-owned (isMarketplaceOwned): no payout account, no vendor payouts.
 */
export async function ensureOfficialStore(db: PrismaClient, env: Record<string, string | undefined> = process.env) {
  const connection = await db.cjConnection.findUnique({ where: { id: "default" }, select: { officialVendorId: true } });
  if (connection?.officialVendorId) {
    const existing = await db.vendor.findUnique({ where: { id: connection.officialVendorId }, select: { id: true, name: true, isMarketplaceOwned: true } });
    if (existing) {
      if (!existing.isMarketplaceOwned) await db.vendor.update({ where: { id: existing.id }, data: { isMarketplaceOwned: true } });
      return { id: existing.id, name: existing.name };
    }
  }
  const bySlug = await db.vendor.findUnique({ where: { slug: OFFICIAL_STORE_SLUG }, select: { id: true, name: true } });
  const vendor = bySlug ?? await db.$transaction(async (tx) => {
    const email = (env.CJ_OFFICIAL_STORE_EMAIL?.trim() || "official-store@gramerbazaar.com").toLowerCase();
    const user = await tx.user.upsert({
      where: { email },
      create: { email, name: OFFICIAL_STORE_NAME, role: "VENDOR", marketingEmailsEnabled: false, reviewRequestEmailsEnabled: false },
      update: {},
      select: { id: true, vendor: { select: { id: true, name: true } } }
    });
    if (user.vendor) return user.vendor;
    return tx.vendor.create({
      data: {
        userId: user.id,
        name: OFFICIAL_STORE_NAME,
        slug: OFFICIAL_STORE_SLUG,
        description: "Products sold and shipped by GramerBazaar.",
        isApproved: true,
        isMarketplaceOwned: true,
        country: "United States",
        countryCode: "US",
        engagementEmailsEnabled: false
      },
      select: { id: true, name: true }
    });
  });
  await db.vendor.update({ where: { id: vendor.id }, data: { isMarketplaceOwned: true } });
  await db.cjConnection.upsert({ where: { id: "default" }, create: { id: "default", officialVendorId: vendor.id }, update: { officialVendorId: vendor.id } });
  return vendor;
}

/**
 * Store that owns a CJ import: a Sub-Admin's own store, otherwise the Official Store.
 * (Master Admin and anything without a Sub-Admin store → GramerBazaar Official Store.)
 */
export async function storeForCjImport(db: PrismaClient, actorId: string | null | undefined) {
  if (actorId) {
    const actor = await db.user.findUnique({ where: { id: actorId }, select: { role: true, vendor: { select: { id: true, name: true } } } });
    if (actor?.role === "SUB_ADMIN" && actor.vendor) return actor.vendor;
  }
  return ensureOfficialStore(db);
}

/**
 * Stores whose CJ-linked items CJ fulfils: the Official Store plus every Sub-Admin store.
 * (Sub-Admin stores are kept after a Sub-Admin is deleted, so they are matched by the isSubAdmin flag too.)
 */
export async function cjFulfilledVendorIds(db: Pick<PrismaClient, "cjConnection" | "vendor">) {
  const [connection, subAdminStores] = await Promise.all([
    db.cjConnection.findUnique({ where: { id: "default" }, select: { officialVendorId: true } }),
    db.vendor.findMany({ where: { user: { OR: [{ role: "SUB_ADMIN" }, { isSubAdmin: true }] } }, select: { id: true } })
  ]);
  return [...new Set([...(connection?.officialVendorId ? [connection.officialVendorId] : []), ...subAdminStores.map((store) => store.id)])];
}
