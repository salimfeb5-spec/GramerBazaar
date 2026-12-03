-- Marketplace-owned stores (GramerBazaar Official Store): no payout account needed, no vendor payouts,
-- all checkout methods offered. Additive: one column with a default; existing vendors stay false.
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "isMarketplaceOwned" BOOLEAN NOT NULL DEFAULT false;

-- Flag only the GramerBazaar Official Store (the vendor recorded on the CJ connection, or its fixed slug).
UPDATE "Vendor" SET "isMarketplaceOwned" = true
WHERE "isMarketplaceOwned" = false
  AND ("slug" = 'gramerbazaar-official-store'
       OR "id" IN (SELECT "officialVendorId" FROM "CjConnection" WHERE "officialVendorId" IS NOT NULL));
