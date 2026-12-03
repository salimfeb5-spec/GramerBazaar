-- Optional promotional badge a vendor picks per product (Clearance, 20% Offer, Black Friday, ...).
-- Display-only: no effect on price, inventory or approval.

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "ProductPromoBadge" AS ENUM ('CLEARANCE', 'OFFER_20', 'OFFER_30', 'OFFER_50', 'BLACK_FRIDAY', 'CHRISTMAS', 'THANKSGIVING');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "promoBadge" "ProductPromoBadge";
