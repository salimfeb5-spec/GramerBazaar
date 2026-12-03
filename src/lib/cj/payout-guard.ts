/**
 * Business rule: marketplace-owned stores (Vendor.isMarketplaceOwned, e.g. the GramerBazaar Official
 * Store that sells CJ products) get no vendor payouts — the customer payment already sits in the
 * GramerBazaar Stripe/PayPal account and CJ is paid from the CJ wallet. Used by the payout allocation
 * queries. Never throws: if the lookup fails the list is empty and payout behaviour is unchanged.
 */
import { prisma } from "@/lib/prisma";

type Db = {
  vendor: { findMany: typeof prisma.vendor.findMany };
  cjConnection: { findUnique: typeof prisma.cjConnection.findUnique };
};

export async function noPayoutVendorIds(db: Db = prisma): Promise<string[]> {
  try {
    const [owned, connection] = await Promise.all([
      db.vendor.findMany({ where: { isMarketplaceOwned: true }, select: { id: true } }),
      db.cjConnection.findUnique({ where: { id: "default" }, select: { officialVendorId: true } })
    ]);
    return [...new Set([...owned.map((vendor) => vendor.id), ...(connection?.officialVendorId ? [connection.officialVendorId] : [])])];
  } catch {
    return [];
  }
}
