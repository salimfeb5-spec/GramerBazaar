ALTER TABLE "User"
ADD COLUMN "passwordChangedAt" TIMESTAMP(3);

ALTER TABLE "ProductVariant"
ALTER COLUMN "size" SET DEFAULT '',
ALTER COLUMN "color" SET DEFAULT '',
ADD COLUMN "attributes" JSONB NOT NULL DEFAULT '{}'::jsonb,
ADD COLUMN "sku" TEXT,
ADD COLUMN "priceAdjustment" DECIMAL(12,2);

DROP INDEX "ProductVariant_productId_size_color_key";

CREATE UNIQUE INDEX "ProductVariant_productId_sku_key"
ON "ProductVariant"("productId", "sku");

ALTER TABLE "ProductMedia"
ALTER COLUMN "data" DROP NOT NULL,
ADD COLUMN "url" TEXT,
ADD COLUMN "publicId" TEXT,
ADD COLUMN "fileName" TEXT;

CREATE UNIQUE INDEX "ProductMedia_publicId_key"
ON "ProductMedia"("publicId");
