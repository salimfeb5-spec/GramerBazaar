-- Bangladesh delivery options for imported (CJ) products, BDT pricing and product videos.
-- Additive only: new enum, new table, nullable/defaulted columns.

CREATE TYPE "ShippingTier" AS ENUM ('EXPRESS', 'STANDARD', 'ECONOMY');

CREATE TABLE "ProductShippingOption" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "tier" "ShippingTier" NOT NULL,
    "methodName" TEXT NOT NULL,
    "costUsd" DECIMAL(12,2) NOT NULL,
    "costBdt" DECIMAL(12,2) NOT NULL,
    "processingDaysMin" INTEGER,
    "processingDaysMax" INTEGER,
    "deliveryDaysMin" INTEGER,
    "deliveryDaysMax" INTEGER,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "source" TEXT NOT NULL DEFAULT 'CJ_DROPSHIPPING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProductShippingOption_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProductShippingOption_productId_tier_key" ON "ProductShippingOption"("productId", "tier");
CREATE INDEX "ProductShippingOption_productId_idx" ON "ProductShippingOption"("productId");
ALTER TABLE "ProductShippingOption" ADD CONSTRAINT "ProductShippingOption_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CartItem" ADD COLUMN IF NOT EXISTS "shippingTier" "ShippingTier";

ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "shippingTier" "ShippingTier";
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "shippingMethod" TEXT;
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "shippingCost" DECIMAL(12,2);

ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "usdToBdtRate" DECIMAL(10,4) NOT NULL DEFAULT 122;
ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "processingDaysMin" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "processingDaysMax" INTEGER NOT NULL DEFAULT 3;

ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "sellingPriceUsd" DECIMAL(12,2);
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "exchangeRateUsed" DECIMAL(10,4);
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "videoUrl" TEXT;
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "bdShippingAvailable" BOOLEAN NOT NULL DEFAULT false;
