CREATE TYPE "ReturnRequestType" AS ENUM ('RETURN', 'REPLACEMENT');
CREATE TYPE "ReturnCaseStatus" AS ENUM (
  'RETURN_REQUESTED',
  'RETURN_REVIEWING',
  'RETURN_APPROVED',
  'RETURN_REJECTED',
  'RETURN_SHIPPED',
  'RETURN_RECEIVED',
  'REFUND_PENDING',
  'REFUNDED',
  'RETURN_CLOSED',
  'REPLACEMENT_REQUESTED',
  'REPLACEMENT_REVIEWING',
  'REPLACEMENT_APPROVED',
  'REPLACEMENT_REJECTED',
  'REPLACEMENT_PREPARING',
  'REPLACEMENT_SHIPPED',
  'REPLACEMENT_DELIVERED',
  'REPLACEMENT_CLOSED'
);
CREATE TYPE "ReturnReason" AS ENUM (
  'SIZE_PROBLEM',
  'WRONG_COLOR',
  'DISCOLORATION',
  'DAMAGED_ITEM',
  'BROKEN_ITEM',
  'MISSING_PARTS',
  'DEFECTIVE_PRODUCT',
  'RECEIVED_WRONG_ITEM',
  'NOT_AS_DESCRIBED',
  'ARRIVED_LATE',
  'CHANGED_MIND',
  'NO_LONGER_NEEDED',
  'OTHER'
);
CREATE TYPE "ReturnShippingResponsibility" AS ENUM ('CUSTOMER', 'VENDOR');
CREATE TYPE "CaseEvidenceType" AS ENUM ('IMAGE', 'VIDEO');
CREATE TYPE "FinancialLedgerType" AS ENUM (
  'SALE',
  'COMMISSION',
  'PAYOUT',
  'REFUND',
  'PARTIAL_REFUND',
  'COMMISSION_REVERSAL',
  'REPLACEMENT',
  'ADJUSTMENT'
);
CREATE TYPE "LedgerAccountType" AS ENUM ('MARKETPLACE', 'VENDOR', 'CUSTOMER');

ALTER TABLE "User" ADD COLUMN "stripeCustomerId" TEXT;
CREATE UNIQUE INDEX "User_stripeCustomerId_key" ON "User"("stripeCustomerId");

ALTER TABLE "Order"
ADD COLUMN "tax" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "discount" DECIMAL(12,2) NOT NULL DEFAULT 0;

CREATE TABLE "ReturnCase" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "orderItemId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "vendorId" TEXT,
  "requestType" "ReturnRequestType" NOT NULL,
  "reason" "ReturnReason" NOT NULL,
  "status" "ReturnCaseStatus" NOT NULL,
  "quantity" INTEGER NOT NULL,
  "comments" TEXT,
  "shippingResponsibility" "ReturnShippingResponsibility" NOT NULL,
  "returnTrackingNumber" TEXT,
  "replacementTrackingNumber" TEXT,
  "refundAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "vendorRefundAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "commissionReversed" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "replacementCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "resolutionNote" TEXT,
  "refundRequestedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ReturnCase_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ReturnCase_customerId_createdAt_idx" ON "ReturnCase"("customerId", "createdAt");
CREATE INDEX "ReturnCase_vendorId_status_createdAt_idx" ON "ReturnCase"("vendorId", "status", "createdAt");
CREATE INDEX "ReturnCase_orderId_createdAt_idx" ON "ReturnCase"("orderId", "createdAt");
CREATE INDEX "ReturnCase_status_updatedAt_idx" ON "ReturnCase"("status", "updatedAt");

CREATE TABLE "ReturnCaseEvidence" (
  "id" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "type" "CaseEvidenceType" NOT NULL,
  "contentType" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "data" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReturnCaseEvidence_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ReturnCaseEvidence_caseId_createdAt_idx" ON "ReturnCaseEvidence"("caseId", "createdAt");

CREATE TABLE "ReturnMessage" (
  "id" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "senderId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReturnMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ReturnMessage_caseId_createdAt_idx" ON "ReturnMessage"("caseId", "createdAt");

CREATE TABLE "ReturnCaseAudit" (
  "id" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "actorId" TEXT,
  "action" TEXT NOT NULL,
  "details" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReturnCaseAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ReturnCaseAudit_caseId_createdAt_idx" ON "ReturnCaseAudit"("caseId", "createdAt");
CREATE INDEX "ReturnCaseAudit_actorId_createdAt_idx" ON "ReturnCaseAudit"("actorId", "createdAt");

CREATE TABLE "StripeRefundRecord" (
  "id" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "stripeRefundId" TEXT,
  "stripePaymentIntentId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "vendorReversalAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "commissionReversed" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL,
  "transferReversalStatus" TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
  "transferReversalAttempts" INTEGER NOT NULL DEFAULT 0,
  "stripeTransferReversalId" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "failureReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StripeRefundRecord_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StripeRefundRecord_stripeRefundId_key" ON "StripeRefundRecord"("stripeRefundId");
CREATE UNIQUE INDEX "StripeRefundRecord_stripeTransferReversalId_key" ON "StripeRefundRecord"("stripeTransferReversalId");
CREATE UNIQUE INDEX "StripeRefundRecord_idempotencyKey_key" ON "StripeRefundRecord"("idempotencyKey");
CREATE INDEX "StripeRefundRecord_caseId_status_idx" ON "StripeRefundRecord"("caseId", "status");

CREATE TABLE "FinancialLedgerEntry" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "orderItemId" TEXT,
  "caseId" TEXT,
  "vendorId" TEXT,
  "userId" TEXT,
  "accountType" "LedgerAccountType" NOT NULL,
  "type" "FinancialLedgerType" NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "description" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "stripeObjectId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FinancialLedgerEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FinancialLedgerEntry_idempotencyKey_key" ON "FinancialLedgerEntry"("idempotencyKey");
CREATE INDEX "FinancialLedgerEntry_orderId_createdAt_idx" ON "FinancialLedgerEntry"("orderId", "createdAt");
CREATE INDEX "FinancialLedgerEntry_vendorId_accountType_createdAt_idx" ON "FinancialLedgerEntry"("vendorId", "accountType", "createdAt");
CREATE INDEX "FinancialLedgerEntry_caseId_createdAt_idx" ON "FinancialLedgerEntry"("caseId", "createdAt");
CREATE INDEX "FinancialLedgerEntry_accountType_type_createdAt_idx" ON "FinancialLedgerEntry"("accountType", "type", "createdAt");

ALTER TABLE "ReturnCase" ADD CONSTRAINT "ReturnCase_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnCase" ADD CONSTRAINT "ReturnCase_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnCase" ADD CONSTRAINT "ReturnCase_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnCase" ADD CONSTRAINT "ReturnCase_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReturnCaseEvidence" ADD CONSTRAINT "ReturnCaseEvidence_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ReturnCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReturnMessage" ADD CONSTRAINT "ReturnMessage_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ReturnCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReturnMessage" ADD CONSTRAINT "ReturnMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnCaseAudit" ADD CONSTRAINT "ReturnCaseAudit_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ReturnCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReturnCaseAudit" ADD CONSTRAINT "ReturnCaseAudit_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StripeRefundRecord" ADD CONSTRAINT "StripeRefundRecord_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ReturnCase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FinancialLedgerEntry" ADD CONSTRAINT "FinancialLedgerEntry_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FinancialLedgerEntry" ADD CONSTRAINT "FinancialLedgerEntry_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FinancialLedgerEntry" ADD CONSTRAINT "FinancialLedgerEntry_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ReturnCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FinancialLedgerEntry" ADD CONSTRAINT "FinancialLedgerEntry_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FinancialLedgerEntry" ADD CONSTRAINT "FinancialLedgerEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "FinancialLedgerEntry_userId_accountType_createdAt_idx" ON "FinancialLedgerEntry"("userId", "accountType", "createdAt");

INSERT INTO "FinancialLedgerEntry" ("id", "orderId", "userId", "accountType", "type", "amount", "currency", "description", "idempotencyKey", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text), o."id", o."userId", 'CUSTOMER', 'SALE', -o."total", o."currency",
       'Customer payment for order ' || o."orderNumber", 'sale-customer-order-' || o."id", o."createdAt"
FROM "Order" o WHERE o."paymentStatus" = 'PAID'
ON CONFLICT ("idempotencyKey") DO NOTHING;

INSERT INTO "FinancialLedgerEntry" ("id", "orderId", "accountType", "type", "amount", "currency", "description", "idempotencyKey", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text), o."id", 'MARKETPLACE', 'SALE', o."total", o."currency",
       'Marketplace collection for order ' || o."orderNumber", 'sale-marketplace-order-' || o."id", o."createdAt"
FROM "Order" o WHERE o."paymentStatus" = 'PAID'
ON CONFLICT ("idempotencyKey") DO NOTHING;

INSERT INTO "FinancialLedgerEntry" ("id", "orderId", "orderItemId", "vendorId", "accountType", "type", "amount", "currency", "description", "idempotencyKey", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text), i."orderId", i."id", i."vendorId", 'VENDOR', 'SALE', i."vendorEarnings", o."currency",
       'Vendor earnings ' || i."productName", 'sale-vendor-' || i."id", o."createdAt"
FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
WHERE o."paymentStatus" = 'PAID' AND i."vendorId" IS NOT NULL
ON CONFLICT ("idempotencyKey") DO NOTHING;

INSERT INTO "FinancialLedgerEntry" ("id", "orderId", "orderItemId", "vendorId", "accountType", "type", "amount", "currency", "description", "idempotencyKey", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text), i."orderId", i."id", i."vendorId", 'MARKETPLACE', 'COMMISSION', i."marketplaceFee", o."currency",
       'Marketplace commission ' || i."productName", 'commission-marketplace-' || i."id", o."createdAt"
FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
WHERE o."paymentStatus" = 'PAID' AND i."vendorId" IS NOT NULL
ON CONFLICT ("idempotencyKey") DO NOTHING;

INSERT INTO "FinancialLedgerEntry" ("id", "orderId", "vendorId", "accountType", "type", "amount", "currency", "description", "idempotencyKey", "stripeObjectId", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text), p."orderId", p."vendorId", 'VENDOR', 'PAYOUT', -p."amount", p."currency",
       'Stripe vendor payout for order ' || p."orderId", 'payout-ledger-vendor-' || p."orderId" || '-' || p."vendorId", p."stripeTransferId", p."createdAt"
FROM "VendorPayout" p WHERE p."status" = 'TRANSFERRED' AND p."stripeTransferId" IS NOT NULL
ON CONFLICT ("idempotencyKey") DO NOTHING;

INSERT INTO "FinancialLedgerEntry" ("id", "orderId", "vendorId", "accountType", "type", "amount", "currency", "description", "idempotencyKey", "stripeObjectId", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text), p."orderId", p."vendorId", 'MARKETPLACE', 'PAYOUT', -p."amount", p."currency",
       'Vendor payout for order ' || p."orderId", 'payout-ledger-marketplace-' || p."orderId" || '-' || p."vendorId", p."stripeTransferId", p."createdAt"
FROM "VendorPayout" p WHERE p."status" = 'TRANSFERRED' AND p."stripeTransferId" IS NOT NULL
ON CONFLICT ("idempotencyKey") DO NOTHING;
