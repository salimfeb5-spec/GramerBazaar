-- DropBazar BD dropshipping: settings, product/variant links, supplier orders, webhook de-duplication. Additive only.
CREATE TYPE "DropbazarOrderStatus" AS ENUM ('QUEUED', 'SENT', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'RETURNED', 'CANCELLED', 'NEEDS_ATTENTION');

CREATE TABLE "DropbazarSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "markupPercent" INTEGER NOT NULL DEFAULT 25,
    "autoImportCategoryIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "autoImportPerRun" INTEGER NOT NULL DEFAULT 20,
    "autoForwardOrders" BOOLEAN NOT NULL DEFAULT true,
    "lastCatalogSyncAt" TIMESTAMP(3),
    "lastOrderSyncAt" TIMESTAMP(3),
    "lastWebhookAt" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DropbazarSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DropbazarProductLink" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "supplierId" INTEGER NOT NULL,
    "supplierTitle" TEXT NOT NULL,
    "costPrice" INTEGER NOT NULL,
    "suggestedPrice" INTEGER,
    "priceLocked" BOOLEAN NOT NULL DEFAULT false,
    "supplierCategory" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "syncStatus" TEXT NOT NULL DEFAULT 'OK',
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DropbazarProductLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DropbazarProductLink_productId_key" ON "DropbazarProductLink"("productId");
CREATE UNIQUE INDEX "DropbazarProductLink_supplierId_key" ON "DropbazarProductLink"("supplierId");
CREATE INDEX "DropbazarProductLink_syncStatus_idx" ON "DropbazarProductLink"("syncStatus");
ALTER TABLE "DropbazarProductLink" ADD CONSTRAINT "DropbazarProductLink_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DropbazarVariantLink" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "supplierVariantId" INTEGER NOT NULL,
    "unit" TEXT NOT NULL,
    "attribute" TEXT NOT NULL,
    "costPrice" INTEGER NOT NULL,
    "productVariantId" TEXT,
    CONSTRAINT "DropbazarVariantLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DropbazarVariantLink_productVariantId_key" ON "DropbazarVariantLink"("productVariantId");
CREATE UNIQUE INDEX "DropbazarVariantLink_linkId_supplierVariantId_key" ON "DropbazarVariantLink"("linkId", "supplierVariantId");
ALTER TABLE "DropbazarVariantLink" ADD CONSTRAINT "DropbazarVariantLink_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "DropbazarProductLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DropbazarOrder" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" "DropbazarOrderStatus" NOT NULL DEFAULT 'QUEUED',
    "supplierOrderId" INTEGER,
    "supplierNumber" TEXT,
    "supplierStatus" TEXT,
    "orderProcess" TEXT,
    "paymentStatus" TEXT,
    "codAmount" INTEGER,
    "courierName" TEXT,
    "trackingCode" TEXT,
    "consignmentId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "attentionReason" TEXT,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DropbazarOrder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DropbazarOrder_orderId_key" ON "DropbazarOrder"("orderId");
CREATE UNIQUE INDEX "DropbazarOrder_supplierOrderId_key" ON "DropbazarOrder"("supplierOrderId");
CREATE INDEX "DropbazarOrder_status_idx" ON "DropbazarOrder"("status");
ALTER TABLE "DropbazarOrder" ADD CONSTRAINT "DropbazarOrder_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DropbazarWebhookEvent" (
    "id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DropbazarWebhookEvent_pkey" PRIMARY KEY ("id")
);
