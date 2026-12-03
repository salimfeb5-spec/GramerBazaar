ALTER TABLE "Vendor"
  ADD COLUMN "affiliateProgramEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "affiliateCommissionPercent" DECIMAL(5, 2) NOT NULL DEFAULT 0;

ALTER TABLE "Vendor" ADD CONSTRAINT "Vendor_affiliateCommissionPercent_check"
  CHECK ("affiliateCommissionPercent" >= 0 AND "affiliateCommissionPercent" <= 100);
