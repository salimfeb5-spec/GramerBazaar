-- Admin control to hide the Earnings / payouts area from a vendor. Idempotent.
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "hideEarningsTab" BOOLEAN NOT NULL DEFAULT false;
