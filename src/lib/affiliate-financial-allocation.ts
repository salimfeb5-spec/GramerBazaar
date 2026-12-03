import { projectAffiliateDistribution } from "./affiliate-projection";

type Shares = { vendor: number; marketplace: number; affiliate: number };
type PreviousRefund = Shares & { amount: number };

function assertCents(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("Financial allocation requires non-negative integer cents.");
  }
}

export function calculateAffiliateSaleAllocation(input: {
  saleCents: number;
  marketplaceCents: number;
  vendorCents: number;
  affiliateBasisPoints: number;
  attributed: boolean;
  programEnabled: boolean;
}): Shares {
  for (const value of [input.saleCents, input.marketplaceCents, input.vendorCents]) assertCents(value);
  if (BigInt(input.marketplaceCents) + BigInt(input.vendorCents) !== BigInt(input.saleCents)) {
    throw new Error("Existing sale shares do not reconcile; administrator review is required.");
  }
  const projection = projectAffiliateDistribution(
    input.saleCents,
    input.marketplaceCents,
    input.attributed && input.programEnabled ? input.affiliateBasisPoints : 0
  );
  if (!Number.isSafeInteger(input.affiliateBasisPoints) || input.affiliateBasisPoints < 0 || input.affiliateBasisPoints > 10000) {
    throw new Error("Affiliate rate must be a whole number of basis points from 0 to 10000.");
  }
  if (projection.vendorCents < 0) throw new Error("Affiliate commission exceeds vendor proceeds; administrator review is required.");
  return { vendor: projection.vendorCents, marketplace: projection.marketplaceCents, affiliate: projection.affiliateCents };
}

export function allocateAffiliateRefund(total: Shares, amount: number, previous: PreviousRefund): Shares {
  for (const value of [total.vendor, total.marketplace, total.affiliate, amount, previous.amount, previous.vendor, previous.marketplace, previous.affiliate]) {
    assertCents(value);
  }
  const sale = BigInt(total.vendor) + BigInt(total.marketplace) + BigInt(total.affiliate);
  if (sale === 0n || sale > BigInt(Number.MAX_SAFE_INTEGER) ||
      BigInt(previous.vendor) + BigInt(previous.marketplace) + BigInt(previous.affiliate) !== BigInt(previous.amount) ||
      previous.vendor > total.vendor || previous.marketplace > total.marketplace || previous.affiliate > total.affiliate ||
      BigInt(previous.amount) + BigInt(amount) > sale) {
    throw new Error("Refund shares do not reconcile with the order item; administrator review is required.");
  }

  const cumulative = BigInt(previous.amount) + BigInt(amount);
  const roundedShare = (share: number) => Number((BigInt(share) * cumulative * 2n + sale) / (2n * sale));
  const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));
  let marketplace = clamp(roundedShare(total.marketplace), previous.marketplace, total.marketplace);
  let affiliate = clamp(roundedShare(total.affiliate), previous.affiliate, total.affiliate);
  const maximumOther = Number(cumulative) - previous.vendor;
  const minimumOther = Math.max(0, Number(cumulative) - total.vendor);

  if (marketplace + affiliate > maximumOther) {
    let excess = marketplace + affiliate - maximumOther;
    const marketplaceExcess = Math.min(excess, marketplace - previous.marketplace);
    marketplace -= marketplaceExcess;
    excess -= marketplaceExcess;
    affiliate -= excess;
  } else if (marketplace + affiliate < minimumOther) {
    let shortfall = minimumOther - marketplace - affiliate;
    const marketplaceCapacity = Math.min(shortfall, total.marketplace - marketplace);
    marketplace += marketplaceCapacity;
    shortfall -= marketplaceCapacity;
    affiliate += shortfall;
  }

  const vendor = Number(cumulative) - marketplace - affiliate;
  if (vendor < previous.vendor || vendor > total.vendor ||
      marketplace < previous.marketplace || marketplace > total.marketplace ||
      affiliate < previous.affiliate || affiliate > total.affiliate) {
    throw new Error("Refund shares cannot be reconciled; administrator review is required.");
  }
  return { vendor: vendor - previous.vendor, marketplace: marketplace - previous.marketplace, affiliate: affiliate - previous.affiliate };
}
