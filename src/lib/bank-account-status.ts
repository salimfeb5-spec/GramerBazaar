/**
 * Seller bank payout status (Stripe Connect). "Connected" only once Stripe reports payouts enabled;
 * an account that started onboarding but is not finished still counts as not connected.
 */
export type BankAccountStatus = "CONNECTED" | "INCOMPLETE" | "NOT_CONNECTED";

export function vendorBankStatus(vendor: { stripeAccountId: string | null; stripePayoutsEnabled: boolean }): BankAccountStatus {
  if (vendor.stripeAccountId && vendor.stripePayoutsEnabled) return "CONNECTED";
  return vendor.stripeAccountId ? "INCOMPLETE" : "NOT_CONNECTED";
}

export const bankStatusLabel: Record<BankAccountStatus, string> = {
  CONNECTED: "Bank Account Connected",
  INCOMPLETE: "Bank Account Not Connected",
  NOT_CONNECTED: "Bank Account Not Connected"
};

/**
 * Prisma filter for Admin → Vendors "Bank account" filter. Marketplace-owned stores (GramerBazaar
 * Official Store) need no payout account, so they are in neither group.
 */
export function bankStatusWhere(filter: "connected" | "not-connected") {
  return filter === "connected"
    ? { isMarketplaceOwned: false, stripeAccountId: { not: null }, stripePayoutsEnabled: true }
    : { isMarketplaceOwned: false, OR: [{ stripeAccountId: null }, { stripePayoutsEnabled: false }] };
}
