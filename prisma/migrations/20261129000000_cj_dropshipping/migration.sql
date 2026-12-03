-- CJ Dropshipping integration (admin-only fulfillment provider). New tables only; no existing
-- table or column is altered. Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS "CjConnection" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "apiKeyEnc" TEXT,
  "apiKeyLast4" TEXT,
  "accessTokenEnc" TEXT,
  "refreshTokenEnc" TEXT,
  "accessTokenExpiresAt" TIMESTAMP(3),
  "refreshTokenExpiresAt" TIMESTAMP(3),
  "openIdEnc" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DISCONNECTED',
  "lastError" TEXT,
  "lastCheckedAt" TIMESTAMP(3),
  "connectedAt" TIMESTAMP(3),
  "officialVendorId" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "markupPercent" DECIMAL(5,2) NOT NULL DEFAULT 40,
  "allowNonUsWarehouses" BOOLEAN NOT NULL DEFAULT false,
  "autoApproveAndPay" BOOLEAN NOT NULL DEFAULT false,
  "webhooksRegisteredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CjConnection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CjConnection_markupPercent_check" CHECK ("markupPercent" >= 0 AND "markupPercent" <= 500),
  CONSTRAINT "CjConnection_status_check" CHECK ("status" IN ('CONNECTED', 'ERROR', 'DISCONNECTED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "CjConnection_officialVendorId_key" ON "CjConnection"("officialVendorId");

CREATE TABLE IF NOT EXISTS "CjProductLink" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "cjPid" TEXT NOT NULL,
  "cjProductSku" TEXT,
  "warehouseCountry" TEXT NOT NULL,
  "warehouseInfo" JSONB,
  "cjProductCost" DECIMAL(12,2) NOT NULL,
  "estShippingCost" DECIMAL(12,2) NOT NULL,
  "logisticName" TEXT,
  "deliveryDaysMin" INTEGER,
  "deliveryDaysMax" INTEGER,
  "markupPercentUsed" DECIMAL(5,2) NOT NULL,
  "priceLocked" BOOLEAN NOT NULL DEFAULT false,
  "lastSyncedAt" TIMESTAMP(3),
  "syncStatus" TEXT NOT NULL DEFAULT 'OK',
  "importedById" TEXT,
  "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CjProductLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CjProductLink_productId_key" ON "CjProductLink"("productId");
CREATE UNIQUE INDEX IF NOT EXISTS "CjProductLink_cjPid_key" ON "CjProductLink"("cjPid");
CREATE INDEX IF NOT EXISTS "CjProductLink_syncStatus_idx" ON "CjProductLink"("syncStatus");

CREATE TABLE IF NOT EXISTS "CjVariantLink" (
  "id" TEXT NOT NULL,
  "productLinkId" TEXT NOT NULL,
  "productVariantId" TEXT,
  "cjVid" TEXT NOT NULL,
  "cjVariantSku" TEXT,
  "cjCost" DECIMAL(12,2) NOT NULL,
  "usStock" INTEGER NOT NULL DEFAULT 0,
  "weightGrams" INTEGER,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CjVariantLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CjVariantLink_productVariantId_key" ON "CjVariantLink"("productVariantId");
CREATE UNIQUE INDEX IF NOT EXISTS "CjVariantLink_cjVid_key" ON "CjVariantLink"("cjVid");
CREATE INDEX IF NOT EXISTS "CjVariantLink_productLinkId_idx" ON "CjVariantLink"("productLinkId");

CREATE TABLE IF NOT EXISTS "CjOrder" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "cjOrderId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "cjStatus" TEXT,
  "customerAmount" DECIMAL(12,2) NOT NULL,
  "cjCost" DECIMAL(12,2),
  "logisticName" TEXT,
  "trackingNumber" TEXT,
  "carrier" TEXT,
  "isSandbox" BOOLEAN NOT NULL DEFAULT false,
  "approvedAt" TIMESTAMP(3),
  "approvedById" TEXT,
  "paidAt" TIMESTAMP(3),
  "paidById" TEXT,
  "cancelledAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "lastSyncedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CjOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CjOrder_status_check" CHECK ("status" IN ('QUEUED', 'CREATED', 'APPROVED', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'NEEDS_ATTENTION')),
  -- Phase 1 rule: CJ is never paid without an admin approval first.
  CONSTRAINT "CjOrder_paid_requires_approval_check" CHECK ("paidAt" IS NULL OR "approvedAt" IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS "CjOrder_orderId_key" ON "CjOrder"("orderId");
CREATE UNIQUE INDEX IF NOT EXISTS "CjOrder_cjOrderId_key" ON "CjOrder"("cjOrderId");
CREATE INDEX IF NOT EXISTS "CjOrder_status_idx" ON "CjOrder"("status");

CREATE TABLE IF NOT EXISTS "CjLog" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "level" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "ref" TEXT,
  "detail" JSONB,
  "actorId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CjLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CjLog_kind_createdAt_idx" ON "CjLog"("kind", "createdAt");
CREATE INDEX IF NOT EXISTS "CjLog_level_createdAt_idx" ON "CjLog"("level", "createdAt");

CREATE TABLE IF NOT EXISTS "CjWebhookEvent" (
  "id" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  "error" TEXT,
  CONSTRAINT "CjWebhookEvent_pkey" PRIMARY KEY ("id")
);

DO $$ BEGIN
  ALTER TABLE "CjProductLink" ADD CONSTRAINT "CjProductLink_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "CjVariantLink" ADD CONSTRAINT "CjVariantLink_productLinkId_fkey" FOREIGN KEY ("productLinkId") REFERENCES "CjProductLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "CjVariantLink" ADD CONSTRAINT "CjVariantLink_productVariantId_fkey" FOREIGN KEY ("productVariantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "CjOrder" ADD CONSTRAINT "CjOrder_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
