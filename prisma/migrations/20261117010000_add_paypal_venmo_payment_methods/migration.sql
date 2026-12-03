-- PayPal and Venmo are vendor payout accounts, so they live on "Vendor" only.
-- (An earlier draft of this migration also added them to "User"; customers never had a
--  use for them and those columns were never created in production, so they were removed.)
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "paypalEmail" TEXT;
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "venmoUsername" TEXT;
