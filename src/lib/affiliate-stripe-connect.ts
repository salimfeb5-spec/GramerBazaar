import type Stripe from "stripe";
import type { PrismaClient } from "@prisma/client";

export async function syncAffiliateStripeAccount(
  client: PrismaClient,
  account: Pick<Stripe.Account, "id" | "details_submitted" | "payouts_enabled" | "capabilities">,
  userId?: string
) {
  const data = {
    detailsSubmitted: account.details_submitted,
    payoutsEnabled: account.payouts_enabled,
    transfersEnabled: account.capabilities?.transfers === "active",
    syncedAt: new Date()
  };
  if (!userId) {
    const updated = await client.affiliatePayoutAccount.updateMany({
      where: { stripeAccountId: account.id },
      data
    });
    return updated.count === 1;
  }
  const affiliate = await client.user.findFirst({
    where: { id: userId, role: "AFFILIATE", isActive: true, emailVerified: { not: null } },
    select: { id: true }
  });
  if (!affiliate) throw new Error("An active, verified affiliate account is required.");
  await client.affiliatePayoutAccount.createMany({
    data: [{ userId, stripeAccountId: account.id, ...data }],
    skipDuplicates: true
  });
  const updated = await client.affiliatePayoutAccount.updateMany({
    where: { userId, stripeAccountId: account.id },
    data
  });
  if (updated.count !== 1) throw new Error("Affiliate Stripe account does not match the saved account.");
  return true;
}
