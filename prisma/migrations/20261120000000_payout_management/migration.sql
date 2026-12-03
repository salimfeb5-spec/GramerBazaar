-- Payout management: vendor earnings, commission records, payout audit log, release metadata.
-- Idempotent: safe to re-run.

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "paymentMethodDetail" TEXT;
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "releasedAt" TIMESTAMP(3);
ALTER TABLE "VendorPayout" ADD COLUMN IF NOT EXISTS "releasedByUserId" TEXT;

CREATE TABLE IF NOT EXISTS "VendorEarning" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "vendorId" TEXT NOT NULL,
  "payoutId" TEXT,
  "grossAmount" DECIMAL(12,2) NOT NULL,
  "shippingAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "taxAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "commissionRate" DECIMAL(5,2) NOT NULL,
  "commissionAmount" DECIMAL(12,2) NOT NULL,
  "affiliateAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "netAmount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "paymentMethod" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VendorEarning_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "VendorEarning_payoutId_key" ON "VendorEarning"("payoutId");
CREATE UNIQUE INDEX IF NOT EXISTS "VendorEarning_orderId_vendorId_key" ON "VendorEarning"("orderId", "vendorId");
CREATE INDEX IF NOT EXISTS "VendorEarning_vendorId_createdAt_idx" ON "VendorEarning"("vendorId", "createdAt");

CREATE TABLE IF NOT EXISTS "CommissionRecord" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "vendorId" TEXT NOT NULL,
  "rate" DECIMAL(5,2) NOT NULL,
  "baseAmount" DECIMAL(12,2) NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommissionRecord_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CommissionRecord_orderId_vendorId_key" ON "CommissionRecord"("orderId", "vendorId");
CREATE INDEX IF NOT EXISTS "CommissionRecord_createdAt_idx" ON "CommissionRecord"("createdAt");

CREATE TABLE IF NOT EXISTS "PayoutLog" (
  "id" TEXT NOT NULL,
  "payoutId" TEXT,
  "orderId" TEXT,
  "vendorId" TEXT,
  "action" TEXT NOT NULL,
  "fromStatus" TEXT,
  "toStatus" TEXT,
  "amount" DECIMAL(12,2),
  "transactionId" TEXT,
  "actorUserId" TEXT,
  "message" TEXT,
  "details" JSONB,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PayoutLog_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PayoutLog_idempotencyKey_key" ON "PayoutLog"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "PayoutLog_payoutId_createdAt_idx" ON "PayoutLog"("payoutId", "createdAt");
CREATE INDEX IF NOT EXISTS "PayoutLog_createdAt_idx" ON "PayoutLog"("createdAt");

DO $$ BEGIN ALTER TABLE "VendorEarning" ADD CONSTRAINT "VendorEarning_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "VendorEarning" ADD CONSTRAINT "VendorEarning_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "VendorEarning" ADD CONSTRAINT "VendorEarning_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "VendorPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "CommissionRecord" ADD CONSTRAINT "CommissionRecord_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "CommissionRecord" ADD CONSTRAINT "CommissionRecord_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "PayoutLog" ADD CONSTRAINT "PayoutLog_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "VendorPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "PayoutLog" ADD CONSTRAINT "PayoutLog_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "PayoutLog" ADD CONSTRAINT "PayoutLog_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Backfill earnings + commission for orders that were already paid (values come from the order lines
-- recorded at checkout; nothing is recalculated).
INSERT INTO "VendorEarning" ("id", "orderId", "vendorId", "payoutId", "grossAmount", "shippingAmount", "taxAmount", "commissionRate", "commissionAmount", "affiliateAmount", "netAmount", "currency", "paymentMethod", "createdAt")
SELECT
  'vearn_' || md5(lines."orderId" || ':' || lines."vendorId"),
  lines."orderId",
  lines."vendorId",
  p."id",
  lines.gross,
  COALESCE(ship.amount, 0),
  0,
  CASE WHEN lines.gross > 0 THEN LEAST(99.99, ROUND(lines.fee / lines.gross * 100, 2)) ELSE 0 END,
  lines.fee,
  lines.affiliate,
  lines.net,
  o."currency",
  o."paymentMethod",
  COALESCE(o."paidAt", o."createdAt")
FROM (
  SELECT i."orderId", i."vendorId",
    SUM(i."unitPrice" * i."quantity") AS gross,
    SUM(i."marketplaceFee") AS fee,
    SUM(COALESCE(ae."amount", 0)) AS affiliate,
    SUM(i."vendorEarnings") AS net
  FROM "OrderItem" i
  LEFT JOIN "AffiliateEarning" ae ON ae."orderItemId" = i."id"
  WHERE i."vendorId" IS NOT NULL
  GROUP BY i."orderId", i."vendorId"
) lines
JOIN "Order" o ON o."id" = lines."orderId" AND o."paymentStatus"::text IN ('PAID', 'REFUNDED')
LEFT JOIN "VendorPayout" p ON p."orderId" = lines."orderId" AND p."vendorId" = lines."vendorId"
LEFT JOIN (
  SELECT "orderId", "vendorId", SUM("shippingCost") AS amount FROM "VendorShippingAllocation" GROUP BY "orderId", "vendorId"
) ship ON ship."orderId" = lines."orderId" AND ship."vendorId" = lines."vendorId"
ON CONFLICT DO NOTHING;

INSERT INTO "CommissionRecord" ("id", "orderId", "vendorId", "rate", "baseAmount", "amount", "currency", "createdAt")
SELECT 'comm_' || md5(e."orderId" || ':' || e."vendorId"), e."orderId", e."vendorId", e."commissionRate", e."grossAmount", e."commissionAmount", e."currency", e."createdAt"
FROM "VendorEarning" e
ON CONFLICT DO NOTHING;

-- Default payout settings (manual release on, auto release off).
INSERT INTO "SiteSetting" ("key", "value", "updatedAt") VALUES
  ('payout_auto_release', 'false', CURRENT_TIMESTAMP),
  ('payout_hold_days', '7', CURRENT_TIMESTAMP),
  ('payout_minimum_amount', '0', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
