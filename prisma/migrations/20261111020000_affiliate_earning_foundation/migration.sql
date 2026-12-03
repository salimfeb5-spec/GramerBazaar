CREATE TABLE "AffiliateWallet" (
  "affiliateId" TEXT PRIMARY KEY,
  "pendingBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "approvedBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "paidBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "recoveryBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AffiliateWallet_nonnegative" CHECK ("pendingBalance" >= 0 AND "approvedBalance" >= 0 AND "paidBalance" >= 0 AND "recoveryBalance" >= 0),
  CONSTRAINT "AffiliateWallet_affiliate_fkey" FOREIGN KEY ("affiliateId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "AffiliateEarning" (
  "id" TEXT PRIMARY KEY,
  "orderItemId" TEXT NOT NULL UNIQUE,
  "affiliateId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "reversedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AffiliateEarning_amount_check" CHECK ("amount" > 0 AND "reversedAmount" >= 0 AND "reversedAmount" <= "amount"),
  CONSTRAINT "AffiliateEarning_status_check" CHECK ("status" IN ('PENDING','APPROVED','PAID','REVERSED')),
  CONSTRAINT "AffiliateEarning_item_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AffiliateEarning_affiliate_fkey" FOREIGN KEY ("affiliateId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AffiliateEarning_affiliateId_createdAt_idx" ON "AffiliateEarning"("affiliateId", "createdAt");
CREATE INDEX "AffiliateEarning_status_createdAt_idx" ON "AffiliateEarning"("status", "createdAt");
CREATE TABLE "AffiliateEarningEntry" (
  "id" TEXT PRIMARY KEY,
  "earningId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "idempotencyKey" TEXT NOT NULL UNIQUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AffiliateEarningEntry_type_check" CHECK ("type" IN ('ACCRUAL','REVERSAL','APPROVAL','PAYOUT')),
  CONSTRAINT "AffiliateEarningEntry_sign_check" CHECK (("type" = 'REVERSAL' AND "amount" < 0) OR ("type" <> 'REVERSAL' AND "amount" > 0)),
  CONSTRAINT "AffiliateEarningEntry_earning_fkey" FOREIGN KEY ("earningId") REFERENCES "AffiliateEarning"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AffiliateEarningEntry_earningId_createdAt_idx" ON "AffiliateEarningEntry"("earningId", "createdAt");
