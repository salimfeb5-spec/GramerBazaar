import Stripe from "stripe";
import { prisma } from "@/lib/prisma";

export async function syncConnectedVendorAccount(account: Stripe.Account, vendorId?: string) {
  const vendor = vendorId
    ? await prisma.vendor.findUnique({ where: { id: vendorId }, select: { id: true } })
    : await prisma.vendor.findUnique({ where: { stripeAccountId: account.id }, select: { id: true } });
  if (!vendor) return null;

  return prisma.vendor.update({
    where: { id: vendor.id },
    data: {
      stripeAccountId: account.id,
      stripeAccountStatus: account.payouts_enabled ? "ACTIVE" : account.details_submitted ? "RESTRICTED" : "ONBOARDING",
      stripeChargesEnabled: account.charges_enabled,
      stripePayoutsEnabled: account.payouts_enabled,
      stripeDetailsSubmitted: account.details_submitted,
      stripeStatusSyncedAt: new Date()
    }
  });
}
