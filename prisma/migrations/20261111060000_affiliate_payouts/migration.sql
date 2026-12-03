ALTER TABLE "AffiliateWallet" ADD COLUMN "processingBalance" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "AffiliateWallet" ADD COLUMN "payoutHold" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AffiliateWallet" DROP CONSTRAINT "AffiliateWallet_nonnegative";
ALTER TABLE "AffiliateWallet" ADD CONSTRAINT "AffiliateWallet_nonnegative" CHECK ("pendingBalance" >= 0 AND "approvedBalance" >= 0 AND "paidBalance" >= 0 AND "recoveryBalance" >= 0 AND "processingBalance" >= 0);

ALTER TABLE "AffiliateEarning" DROP CONSTRAINT "AffiliateEarning_status_check";
ALTER TABLE "AffiliateEarning" ADD CONSTRAINT "AffiliateEarning_status_check" CHECK ("status" IN ('PENDING','APPROVED','PROCESSING','PAID','REVERSED'));

ALTER TABLE "AffiliateEarningEntry" DROP CONSTRAINT "AffiliateEarningEntry_type_check";
ALTER TABLE "AffiliateEarningEntry" DROP CONSTRAINT "AffiliateEarningEntry_sign_check";
ALTER TABLE "AffiliateEarningEntry" ADD CONSTRAINT "AffiliateEarningEntry_type_check" CHECK ("type" IN ('ACCRUAL','REVERSAL','APPROVAL','PAYOUT','PAYOUT_REVERSAL'));
ALTER TABLE "AffiliateEarningEntry" ADD CONSTRAINT "AffiliateEarningEntry_sign_check" CHECK (("type" IN ('REVERSAL','PAYOUT_REVERSAL') AND "amount" < 0) OR ("type" NOT IN ('REVERSAL','PAYOUT_REVERSAL') AND "amount" > 0));

CREATE TABLE "AffiliatePayout" (
  "id" TEXT PRIMARY KEY,
  "affiliateId" TEXT NOT NULL,
  "stripeAccountId" TEXT NOT NULL,
  "grossAmount" DECIMAL(12,2) NOT NULL,
  "recoveryApplied" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "status" TEXT NOT NULL,
  "outcomeUnknown" BOOLEAN NOT NULL DEFAULT false,
  "stripeTransferId" TEXT UNIQUE,
  "transferStatus" TEXT,
  "idempotencyKey" TEXT NOT NULL UNIQUE,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "firstAttemptAt" TIMESTAMP(3),
  "lastAttemptAt" TIMESTAMP(3),
  "leaseUntil" TIMESTAMP(3),
  "failureReason" TEXT,
  "paidAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AffiliatePayout_status_check" CHECK ("status" IN ('PROCESSING','PAID','FAILED','REVERSED')),
  CONSTRAINT "AffiliatePayout_amounts_check" CHECK ("grossAmount" > 0 AND "recoveryApplied" >= 0 AND "amount" >= 0 AND "amount" = "grossAmount" - "recoveryApplied"),
  CONSTRAINT "AffiliatePayout_affiliate_fkey" FOREIGN KEY ("affiliateId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AffiliatePayout_affiliateId_createdAt_idx" ON "AffiliatePayout"("affiliateId", "createdAt");
CREATE INDEX "AffiliatePayout_status_leaseUntil_idx" ON "AffiliatePayout"("status", "leaseUntil");
CREATE UNIQUE INDEX "AffiliatePayout_one_processing_idx" ON "AffiliatePayout"("affiliateId") WHERE "status" = 'PROCESSING';

CREATE TABLE "AffiliatePayoutItem" (
  "id" TEXT PRIMARY KEY,
  "payoutId" TEXT NOT NULL,
  "earningId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  CONSTRAINT "AffiliatePayoutItem_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "AffiliatePayoutItem_payout_fkey" FOREIGN KEY ("payoutId") REFERENCES "AffiliatePayout"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AffiliatePayoutItem_earning_fkey" FOREIGN KEY ("earningId") REFERENCES "AffiliateEarning"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AffiliatePayoutItem_payoutId_earningId_key" ON "AffiliatePayoutItem"("payoutId", "earningId");
CREATE INDEX "AffiliatePayoutItem_earningId_idx" ON "AffiliatePayoutItem"("earningId");

CREATE TABLE "AffiliatePayoutEvent" (
  "id" TEXT PRIMARY KEY,
  "payoutId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AffiliatePayoutEvent_payout_fkey" FOREIGN KEY ("payoutId") REFERENCES "AffiliatePayout"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AffiliatePayoutEvent_payoutId_createdAt_idx" ON "AffiliatePayoutEvent"("payoutId", "createdAt");
