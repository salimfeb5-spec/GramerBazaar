-- Supplier cost in Taka alongside the USD supplier cost (additive, nullable).
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "cjProductCostBdt" DECIMAL(12,2);
ALTER TABLE "CjVariantLink" ADD COLUMN IF NOT EXISTS "cjCostBdt" DECIMAL(12,2);
