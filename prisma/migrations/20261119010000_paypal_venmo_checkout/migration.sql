-- PayPal + Venmo checkout alongside Stripe, and provider-neutral vendor payouts / refunds.
-- Idempotent: safe to re-run.

DO $$ BEGIN
  CREATE TYPE "PaymentProvider" AS ENUM ('STRIPE', 'PAYPAL', 'VENMO');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "VendorPayoutMethod" AS ENUM ('STRIPE', 'PAYPAL', 'VENMO');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PayoutProvider" AS ENUM ('STRIPE_CONNECT', 'MANUAL', 'PAYPAL_PAYOUTS');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Order: who confirmed the customer payment, its transaction id, PayPal order id, paid timestamp.
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "paymentProvider" "PaymentProvider";
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "paymentTransactionId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "paypalOrderId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "Order_paymentTransactionId_key" ON "Order"("paymentTransactionId");
CREATE UNIQUE INDEX IF NOT EXISTS "Order_paypalOrderId_key" ON "Order"("paypalOrderId");
CREATE INDEX IF NOT EXISTS "Order_paymentProvider_paymentStatus_createdAt_idx" ON "Order"("paymentProvider", "paymentStatus", "createdAt");

UPDATE "Order" SET "paymentProvider" = 'STRIPE'
  WHERE "paymentMethod" = 'STRIPE' AND "paymentProvider" IS NULL;
UPDATE "Order" SET "paymentTransactionId" = "stripePaymentIntentId"
  WHERE "stripePaymentIntentId" IS NOT NULL AND "paymentTransactionId" IS NULL;

-- Vendor: preferred payout method (independent of how customers pay).
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "payoutMethod" "VendorPayoutMethod";

-- VendorPayout: method / provider / destination / transaction id for every payout.
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "payoutMethod" "VendorPayoutMethod" NOT NULL DEFAULT 'STRIPE';
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "payoutProvider" "PayoutProvider" NOT NULL DEFAULT 'STRIPE_CONNECT';
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "payoutDestination" TEXT;
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "payoutTransactionId" TEXT;
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "payoutBatchId" TEXT;
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "paidManuallyAt" TIMESTAMP(3);
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "paidManuallyByUserId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "VendorPayout_payoutTransactionId_key" ON "VendorPayout"("payoutTransactionId");

UPDATE "VendorPayout" SET "payoutTransactionId" = "stripeTransferId"
  WHERE "stripeTransferId" IS NOT NULL AND "payoutTransactionId" IS NULL;

-- Refund records: which provider issued the refund (columns stripeRefundId / stripePaymentIntentId
-- hold the provider refund id / payment reference).
ALTER TABLE "StripeRefundRecord" ADD COLUMN IF NOT EXISTS "refundProvider" "PaymentProvider" NOT NULL DEFAULT 'STRIPE';
ALTER TABLE "DeliveryDisputeRefund" ADD COLUMN IF NOT EXISTS "refundProvider" "PaymentProvider" NOT NULL DEFAULT 'STRIPE';

-- PayPal webhook dedupe / retry bookkeeping.
CREATE TABLE IF NOT EXISTS "PayPalWebhookEvent" (
  "id" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "resourceId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PROCESSING',
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  CONSTRAINT "PayPalWebhookEvent_pkey" PRIMARY KEY ("id")
);
