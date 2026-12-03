CREATE TYPE "ProductStatus" AS ENUM ('ACTIVE', 'SOLD', 'DRAFT');

ALTER TABLE "Vendor"
ADD COLUMN "country" TEXT NOT NULL DEFAULT 'United States',
ADD COLUMN "countryCode" TEXT NOT NULL DEFAULT 'US',
ADD COLUMN "city" TEXT,
ADD COLUMN "state" TEXT,
ADD COLUMN "addressLine" TEXT;

ALTER TABLE "Product"
ADD COLUMN "sku" TEXT,
ADD COLUMN "shippingWeight" DECIMAL(10,3),
ADD COLUMN "shippingLength" DECIMAL(10,2),
ADD COLUMN "shippingWidth" DECIMAL(10,2),
ADD COLUMN "shippingHeight" DECIMAL(10,2),
ADD COLUMN "vendorCost" DECIMAL(12,2),
ADD COLUMN "wholesaleCost" DECIMAL(12,2),
ADD COLUMN "stockAlertLevel" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN "barcode" TEXT,
ADD COLUMN "status" "ProductStatus" NOT NULL DEFAULT 'ACTIVE';

CREATE UNIQUE INDEX "Product_sku_key" ON "Product"("sku");
CREATE UNIQUE INDEX "Product_barcode_key" ON "Product"("barcode");
CREATE INDEX "Product_status_isApproved_isActive_idx" ON "Product"("status", "isApproved", "isActive");

ALTER TABLE "Order"
ADD COLUMN "addressLine2" TEXT,
ADD COLUMN "state" TEXT,
ADD COLUMN "country" TEXT NOT NULL DEFAULT 'US',
ADD COLUMN "orderNotes" TEXT;

INSERT INTO "SiteSetting" ("key", "value", "updatedAt")
VALUES ('marketplace_commission_rate', '5', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

UPDATE "HeroSlide"
SET
  "title" = 'Are You a Small Business Owner in the USA?',
  "subtitle" = E'Sell your Bangladeshi, Indian, Pakistani, Nepali and Asian products FREE.\n✓ Saree  ✓ Three Piece  ✓ Panjabi  ✓ Hijab\n✓ Islamic Products  ✓ Handmade Products\n✓ Cultural Products  ✓ Home Made Food\nJoin GramerBazaar Marketplace.',
  "buttonText" = 'Become a Vendor',
  "buttonLink" = '/vendor'
WHERE "sortOrder" = 0;
