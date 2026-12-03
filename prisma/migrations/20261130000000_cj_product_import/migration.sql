-- CJ Step 2: product import & inventory sync. Changes CJ tables only. Idempotent: safe to re-run.

ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'CJ_DROPSHIPPING';
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "cjCategoryId" TEXT;
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "cjCategoryName" TEXT;
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "productWeightGrams" INTEGER;
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "packingWeightGrams" INTEGER;
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "usStockTotal" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "lastSyncError" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "CjProductLink_cjProductSku_key" ON "CjProductLink"("cjProductSku");

ALTER TABLE "CjVariantLink" ADD COLUMN IF NOT EXISTS "variantKey" TEXT;
ALTER TABLE "CjVariantLink" ADD COLUMN IF NOT EXISTS "lengthMm" INTEGER;
ALTER TABLE "CjVariantLink" ADD COLUMN IF NOT EXISTS "widthMm" INTEGER;
ALTER TABLE "CjVariantLink" ADD COLUMN IF NOT EXISTS "heightMm" INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS "CjVariantLink_cjVariantSku_key" ON "CjVariantLink"("cjVariantSku");
