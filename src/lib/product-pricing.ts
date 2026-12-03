export function calculateProductPricing(vendorPrice: number, commissionRate: number) {
  const vendorPriceCents = Math.round(vendorPrice * 100);
  const platformFeeCents = Math.round(vendorPriceCents * commissionRate / 100);

  return {
    vendorPrice: vendorPriceCents / 100,
    platformFee: platformFeeCents / 100,
    listingPrice: (vendorPriceCents + platformFeeCents) / 100
  };
}
