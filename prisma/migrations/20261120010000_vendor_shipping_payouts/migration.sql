-- Vendor receives the shipping the customer paid (no commission on shipping). Idempotent.
-- Applies to orders paid from now on; earlier payouts keep the amount they were created with
-- (shippingAmount 0), so refunds/chargebacks never claw back shipping a vendor was not paid.
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "shippingAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "PaymentReversalAllocation" ADD COLUMN IF NOT EXISTS "shippingAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
