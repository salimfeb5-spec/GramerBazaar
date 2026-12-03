ALTER TYPE "DeliveryDisputeStatus" ADD VALUE IF NOT EXISTS 'UNDER_REVIEW';
ALTER TYPE "DeliveryDisputeStatus" ADD VALUE IF NOT EXISTS 'DELIVERY_CONFIRMED';
ALTER TYPE "DeliveryDisputeStatus" ADD VALUE IF NOT EXISTS 'REFUND_APPROVED';
ALTER TYPE "DeliveryDisputeStatus" ADD VALUE IF NOT EXISTS 'CLAIM_REJECTED';
ALTER TYPE "DeliveryDisputeStatus" ADD VALUE IF NOT EXISTS 'CARRIER_LOSS';
ALTER TYPE "DeliveryDisputeStatus" ADD VALUE IF NOT EXISTS 'SETTLED';
ALTER TYPE "DeliveryDisputeStatus" ADD VALUE IF NOT EXISTS 'CLOSED';

ALTER TABLE "VendorWallet" ADD COLUMN "recoveredAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Vendor"
  ADD COLUMN "stripeAccountStatus" TEXT,
  ADD COLUMN "stripeChargesEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "stripePayoutsEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "stripeDetailsSubmitted" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "stripeStatusSyncedAt" TIMESTAMP(3);
ALTER TABLE "VendorPayout"
  ADD COLUMN "attemptCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastAttemptAt" TIMESTAMP(3),
  ADD COLUMN "failureReason" TEXT,
  ADD COLUMN "transferStatus" TEXT NOT NULL DEFAULT 'NOT_STARTED';

CREATE TABLE "VendorPayoutAttempt" (
  "id" TEXT NOT NULL,
  "payoutId" TEXT NOT NULL,
  "attemptNumber" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PROCESSING',
  "stripeTransferId" TEXT,
  "failureReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VendorPayoutAttempt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VendorPayoutAttempt_payoutId_attemptNumber_key" ON "VendorPayoutAttempt"("payoutId", "attemptNumber");
CREATE INDEX "VendorPayoutAttempt_status_createdAt_idx" ON "VendorPayoutAttempt"("status", "createdAt");
ALTER TABLE "VendorPayoutAttempt" ADD CONSTRAINT "VendorPayoutAttempt_payoutId_fkey"
  FOREIGN KEY ("payoutId") REFERENCES "VendorPayout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DeliveryDisputeRefund" (
  "id" TEXT NOT NULL,
  "disputeId" TEXT NOT NULL,
  "stripeRefundId" TEXT,
  "stripePaymentIntentId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'requested',
  "attemptCount" INTEGER NOT NULL DEFAULT 1,
  "idempotencyKey" TEXT NOT NULL,
  "failureReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DeliveryDisputeRefund_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeliveryDisputeRefund_disputeId_key" ON "DeliveryDisputeRefund"("disputeId");
CREATE UNIQUE INDEX "DeliveryDisputeRefund_stripeRefundId_key" ON "DeliveryDisputeRefund"("stripeRefundId");
CREATE UNIQUE INDEX "DeliveryDisputeRefund_idempotencyKey_key" ON "DeliveryDisputeRefund"("idempotencyKey");
ALTER TABLE "DeliveryDisputeRefund" ADD CONSTRAINT "DeliveryDisputeRefund_disputeId_fkey"
  FOREIGN KEY ("disputeId") REFERENCES "DeliveryDispute"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "DeliveryDisputeRefundAllocation" (
  "id" TEXT NOT NULL,
  "refundId" TEXT NOT NULL,
  "vendorId" TEXT,
  "stripeTransferId" TEXT,
  "stripeReversalId" TEXT,
  "vendorAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "transferAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "commissionAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "reversalStatus" TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
  "reversalAttempts" INTEGER NOT NULL DEFAULT 0,
  "failureReason" TEXT,
  CONSTRAINT "DeliveryDisputeRefundAllocation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeliveryDisputeRefundAllocation_stripeReversalId_key" ON "DeliveryDisputeRefundAllocation"("stripeReversalId");
CREATE INDEX "DeliveryDisputeRefundAllocation_refundId_reversalStatus_idx" ON "DeliveryDisputeRefundAllocation"("refundId", "reversalStatus");
CREATE INDEX "DeliveryDisputeRefundAllocation_vendorId_reversalStatus_idx" ON "DeliveryDisputeRefundAllocation"("vendorId", "reversalStatus");
ALTER TABLE "DeliveryDisputeRefundAllocation" ADD CONSTRAINT "DeliveryDisputeRefundAllocation_refundId_fkey"
  FOREIGN KEY ("refundId") REFERENCES "DeliveryDisputeRefund"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "StripeChargeDispute" (
  "id" TEXT NOT NULL,
  "stripeDisputeId" TEXT NOT NULL,
  "stripeChargeId" TEXT NOT NULL,
  "stripePaymentIntentId" TEXT,
  "orderId" TEXT,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "evidenceDueAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StripeChargeDispute_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StripeChargeDispute_stripeDisputeId_key" ON "StripeChargeDispute"("stripeDisputeId");
CREATE INDEX "StripeChargeDispute_status_createdAt_idx" ON "StripeChargeDispute"("status", "createdAt");
CREATE INDEX "StripeChargeDispute_orderId_status_idx" ON "StripeChargeDispute"("orderId", "status");
ALTER TABLE "StripeChargeDispute" ADD CONSTRAINT "StripeChargeDispute_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "StripeBankPayout" (
  "id" TEXT NOT NULL,
  "stripePayoutId" TEXT NOT NULL,
  "vendorId" TEXT,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "failureCode" TEXT,
  "failureMessage" TEXT,
  "arrivalDate" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StripeBankPayout_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StripeBankPayout_stripePayoutId_key" ON "StripeBankPayout"("stripePayoutId");
CREATE INDEX "StripeBankPayout_vendorId_status_idx" ON "StripeBankPayout"("vendorId", "status");
CREATE INDEX "StripeBankPayout_status_createdAt_idx" ON "StripeBankPayout"("status", "createdAt");
ALTER TABLE "StripeBankPayout" ADD CONSTRAINT "StripeBankPayout_vendorId_fkey"
  FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
