ALTER TABLE "StripeRefundRecord"
  ADD COLUMN "affiliateReversalAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "StripeRefundRecord"
  ADD CONSTRAINT "StripeRefundRecord_affiliateReversal_nonnegative"
  CHECK ("affiliateReversalAmount" >= 0);
