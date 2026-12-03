-- Schema/migration drift fix: payout-method columns and enums that exist in schema.prisma but were
-- never created by a migration (Vendor.payoutMethod, VendorPayout.payoutMethod/payoutTransactionId/
-- payoutBatchId, VendorPayout.payoutProvider as "PayoutProvider", refund provider columns).
-- Without them every query that reads a Vendor or VendorPayout fails (P2022 column does not exist).
-- Idempotent: safe on a database that already has them (e.g. after `prisma db push`).

DO $$ BEGIN
  CREATE TYPE "VendorPayoutMethod" AS ENUM ('STRIPE', 'PAYPAL', 'VENMO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "PayoutProvider" AS ENUM ('STRIPE_CONNECT', 'MANUAL', 'PAYPAL_PAYOUTS');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "payoutMethod" "VendorPayoutMethod";

ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "payoutMethod" "VendorPayoutMethod" NOT NULL DEFAULT 'STRIPE';
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "payoutTransactionId" TEXT;
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "payoutBatchId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "VendorPayout_payoutTransactionId_key" ON "VendorPayout"("payoutTransactionId");

-- VendorPayout.payoutProvider was created as "PaymentProvider" (STRIPE/PAYPAL/VENMO) by
-- 20261119010000_paypal_venmo_checkout; the app now stores the payout rail ("PayoutProvider").
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'VendorPayout' AND column_name = 'payoutProvider' AND udt_name = 'PaymentProvider'
  ) THEN
    UPDATE "VendorPayout" SET "payoutMethod" = CASE "payoutProvider"::text WHEN 'PAYPAL' THEN 'PAYPAL'::"VendorPayoutMethod" WHEN 'VENMO' THEN 'VENMO'::"VendorPayoutMethod" ELSE 'STRIPE'::"VendorPayoutMethod" END;
    ALTER TABLE "VendorPayout" ALTER COLUMN "payoutProvider" DROP DEFAULT;
    ALTER TABLE "VendorPayout" ALTER COLUMN "payoutProvider" TYPE "PayoutProvider"
      USING (CASE "payoutProvider"::text WHEN 'STRIPE' THEN 'STRIPE_CONNECT' ELSE 'PAYPAL_PAYOUTS' END)::"PayoutProvider";
    ALTER TABLE "VendorPayout" ALTER COLUMN "payoutProvider" SET DEFAULT 'STRIPE_CONNECT';
  END IF;
END $$;
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "payoutProvider" "PayoutProvider" NOT NULL DEFAULT 'STRIPE_CONNECT';

ALTER TABLE "DeliveryDisputeRefund" ADD COLUMN IF NOT EXISTS "refundProvider" "PaymentProvider" NOT NULL DEFAULT 'STRIPE';
ALTER TABLE "StripeRefundRecord" ADD COLUMN IF NOT EXISTS "refundProvider" "PaymentProvider" NOT NULL DEFAULT 'STRIPE';
