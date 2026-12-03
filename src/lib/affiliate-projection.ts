export function projectAffiliateDistribution(saleCents: number, marketplaceCents: number, affiliateBasisPoints: number) {
  if (!Number.isSafeInteger(saleCents) || saleCents < 0 ||
      !Number.isSafeInteger(marketplaceCents) || marketplaceCents < 0 || marketplaceCents > saleCents ||
      !Number.isSafeInteger(affiliateBasisPoints) || affiliateBasisPoints < 0 || affiliateBasisPoints > 10000) {
    throw new Error("Invalid affiliate projection inputs.");
  }
  const affiliateCents = Number((BigInt(saleCents) * BigInt(affiliateBasisPoints) + 5000n) / 10000n);
  const vendorCents = saleCents - marketplaceCents - affiliateCents;
  return { saleCents, marketplaceCents, affiliateCents, vendorCents };
}
