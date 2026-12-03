ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'PAID';
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'DELIVERY_PENDING_CONFIRMATION';
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'RETURN_WINDOW_ACTIVE';
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'PAYOUT_READY';
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'PAID_OUT';
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'COMPLETED';

CREATE TYPE "DeliveryIssueReason" AS ENUM (
  'PACKAGE_NOT_RECEIVED',
  'WRONG_ADDRESS',
  'DAMAGED_PACKAGE',
  'MISSING_PACKAGE',
  'OTHER'
);
CREATE TYPE "DeliveryDisputeStatus" AS ENUM (
  'OPEN',
  'MANUAL_REVIEW',
  'RESOLVED_DELIVERED',
  'RESOLVED_REFUNDED'
);

ALTER TABLE "Order"
ADD COLUMN "deliveryMarkedAt" TIMESTAMP(3),
ADD COLUMN "deliveryAcceptedAt" TIMESTAMP(3),
ADD COLUMN "disputeWindowEndsAt" TIMESTAMP(3),
ADD COLUMN "returnWindowEndsAt" TIMESTAMP(3),
ADD COLUMN "payoutReadyAt" TIMESTAMP(3),
ADD COLUMN "paidOutAt" TIMESTAMP(3);

ALTER TABLE "Shipment" ADD COLUMN "trackingUrl" TEXT;

CREATE TABLE "VendorWallet" (
  "id" TEXT NOT NULL,
  "vendorId" TEXT NOT NULL,
  "pendingBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "availableBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "paidBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "refundDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "commissionDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "recoveryBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VendorWallet_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VendorWallet_vendorId_key" ON "VendorWallet"("vendorId");
ALTER TABLE "VendorWallet" ADD CONSTRAINT "VendorWallet_vendorId_fkey"
FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "VendorWallet" ("id", "vendorId", "updatedAt")
SELECT md5(random()::text || clock_timestamp()::text), v."id", CURRENT_TIMESTAMP
FROM "Vendor" v
ON CONFLICT ("vendorId") DO NOTHING;

UPDATE "VendorWallet" w
SET
  "pendingBalance" = COALESCE((
    SELECT SUM(p."amount") FROM "VendorPayout" p
    WHERE p."vendorId" = w."vendorId" AND p."status" IN ('PENDING', 'HELD')
  ), 0),
  "availableBalance" = COALESCE((
    SELECT SUM(p."amount") FROM "VendorPayout" p
    WHERE p."vendorId" = w."vendorId" AND p."status" IN ('READY', 'FAILED')
  ), 0),
  "paidBalance" = COALESCE((
    SELECT SUM(p."amount") FROM "VendorPayout" p
    WHERE p."vendorId" = w."vendorId" AND p."status" IN ('TRANSFERRED', 'PARTIALLY_REVERSED', 'REVERSED')
  ), 0);

CREATE TABLE "DeliveryDispute" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "reason" "DeliveryIssueReason" NOT NULL,
  "details" TEXT,
  "status" "DeliveryDisputeStatus" NOT NULL DEFAULT 'OPEN',
  "resolution" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DeliveryDispute_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DeliveryDispute_orderId_status_idx" ON "DeliveryDispute"("orderId", "status");
CREATE INDEX "DeliveryDispute_status_createdAt_idx" ON "DeliveryDispute"("status", "createdAt");
ALTER TABLE "DeliveryDispute" ADD CONSTRAINT "DeliveryDispute_orderId_fkey"
FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DeliveryDispute" ADD CONSTRAINT "DeliveryDispute_customerId_fkey"
FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "DeliveryDisputeAudit" (
  "id" TEXT NOT NULL,
  "disputeId" TEXT NOT NULL,
  "actorId" TEXT,
  "action" TEXT NOT NULL,
  "details" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeliveryDisputeAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DeliveryDisputeAudit_disputeId_createdAt_idx" ON "DeliveryDisputeAudit"("disputeId", "createdAt");
CREATE INDEX "DeliveryDisputeAudit_actorId_createdAt_idx" ON "DeliveryDisputeAudit"("actorId", "createdAt");
ALTER TABLE "DeliveryDisputeAudit" ADD CONSTRAINT "DeliveryDisputeAudit_disputeId_fkey"
FOREIGN KEY ("disputeId") REFERENCES "DeliveryDispute"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeliveryDisputeAudit" ADD CONSTRAINT "DeliveryDisputeAudit_actorId_fkey"
FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Order_status_returnWindowEndsAt_idx" ON "Order"("status", "returnWindowEndsAt");
CREATE INDEX "Order_status_disputeWindowEndsAt_idx" ON "Order"("status", "disputeWindowEndsAt");
