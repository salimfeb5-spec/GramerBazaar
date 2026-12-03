-- PayPal / Venmo dispute lifecycle, payment reversals and audit trail. Idempotent.

CREATE TABLE IF NOT EXISTS "PayPalDispute" (
  "id" TEXT NOT NULL,
  "paypalDisputeId" TEXT NOT NULL,
  "orderId" TEXT,
  "provider" "PaymentProvider" NOT NULL DEFAULT 'PAYPAL',
  "captureId" TEXT,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL,
  "reason" TEXT,
  "status" TEXT NOT NULL,
  "lifecycleStage" TEXT,
  "channel" TEXT,
  "outcome" TEXT,
  "refundedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "sellerResponseDueAt" TIMESTAMP(3),
  "paypalCreatedAt" TIMESTAMP(3),
  "paypalUpdatedAt" TIMESTAMP(3),
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PayPalDispute_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PayPalDispute_paypalDisputeId_key" ON "PayPalDispute"("paypalDisputeId");
CREATE INDEX IF NOT EXISTS "PayPalDispute_status_createdAt_idx" ON "PayPalDispute"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "PayPalDispute_orderId_status_idx" ON "PayPalDispute"("orderId", "status");
CREATE INDEX IF NOT EXISTS "PayPalDispute_captureId_idx" ON "PayPalDispute"("captureId");

CREATE TABLE IF NOT EXISTS "PaymentReversal" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "provider" "PaymentProvider" NOT NULL,
  "source" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "providerReference" TEXT NOT NULL,
  "paypalDisputeId" TEXT,
  "requestedAmount" DECIMAL(12,2) NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "vendorAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "commissionAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "affiliateAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "shippingAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "settledAt" TIMESTAMP(3),
  CONSTRAINT "PaymentReversal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentReversal_idempotencyKey_key" ON "PaymentReversal"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "PaymentReversal_orderId_status_idx" ON "PaymentReversal"("orderId", "status");
CREATE INDEX IF NOT EXISTS "PaymentReversal_status_createdAt_idx" ON "PaymentReversal"("status", "createdAt");

CREATE TABLE IF NOT EXISTS "PaymentReversalAllocation" (
  "id" TEXT NOT NULL,
  "reversalId" TEXT NOT NULL,
  "orderItemId" TEXT NOT NULL,
  "vendorId" TEXT,
  "vendorAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "commissionAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "affiliateAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "payoutStatus" TEXT,
  "recoveryAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  CONSTRAINT "PaymentReversalAllocation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentReversalAllocation_reversalId_orderItemId_key" ON "PaymentReversalAllocation"("reversalId", "orderItemId");
CREATE INDEX IF NOT EXISTS "PaymentReversalAllocation_vendorId_idx" ON "PaymentReversalAllocation"("vendorId");

CREATE TABLE IF NOT EXISTS "PaymentAuditEvent" (
  "id" TEXT NOT NULL,
  "orderId" TEXT,
  "paypalDisputeId" TEXT,
  "paymentReversalId" TEXT,
  "action" TEXT NOT NULL,
  "details" JSONB,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentAuditEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentAuditEvent_idempotencyKey_key" ON "PaymentAuditEvent"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "PaymentAuditEvent_orderId_createdAt_idx" ON "PaymentAuditEvent"("orderId", "createdAt");
CREATE INDEX IF NOT EXISTS "PaymentAuditEvent_paypalDisputeId_createdAt_idx" ON "PaymentAuditEvent"("paypalDisputeId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "PayPalDispute" ADD CONSTRAINT "PayPalDispute_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PaymentReversal" ADD CONSTRAINT "PaymentReversal_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PaymentReversal" ADD CONSTRAINT "PaymentReversal_paypalDisputeId_fkey" FOREIGN KEY ("paypalDisputeId") REFERENCES "PayPalDispute"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PaymentReversalAllocation" ADD CONSTRAINT "PaymentReversalAllocation_reversalId_fkey" FOREIGN KEY ("reversalId") REFERENCES "PaymentReversal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PaymentReversalAllocation" ADD CONSTRAINT "PaymentReversalAllocation_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PaymentAuditEvent" ADD CONSTRAINT "PaymentAuditEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PaymentAuditEvent" ADD CONSTRAINT "PaymentAuditEvent_paypalDisputeId_fkey" FOREIGN KEY ("paypalDisputeId") REFERENCES "PayPalDispute"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PaymentAuditEvent" ADD CONSTRAINT "PaymentAuditEvent_paymentReversalId_fkey" FOREIGN KEY ("paymentReversalId") REFERENCES "PaymentReversal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
