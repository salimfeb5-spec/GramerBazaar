-- Dropshipping.com.bd (Mohasagor) supplier integration: settings, catalog copy, product/variant links,
-- supplier orders, history and the API call log for the 5-per-minute limit.
-- Additive only: new tables, no change to existing tables or data. Separate from DropBazar BD.

CREATE TABLE "DropshippingBdSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "markupPercent" INTEGER NOT NULL DEFAULT 25,
    "defaultVendorId" TEXT,
    "inStockQuantity" INTEGER NOT NULL DEFAULT 20,
    "catalogNextPage" INTEGER NOT NULL DEFAULT 1,
    "catalogLastPage" INTEGER,
    "catalogTotal" INTEGER,
    "catalogCursor" TIMESTAMP(3),
    "catalogPassStartedAt" TIMESTAMP(3),
    "catalogFullSyncAt" TIMESTAMP(3),
    "lastCatalogSyncAt" TIMESTAMP(3),
    "lastAvailabilitySyncAt" TIMESTAMP(3),
    "lastOrderSyncAt" TIMESTAMP(3),
    "lastCitiesSyncAt" TIMESTAMP(3),
    "cities" JSONB,
    "lastConnectionOkAt" TIMESTAMP(3),
    "lastConnectionError" TEXT,
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DropshippingBdSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DropshippingBdCatalogItem" (
    "productCode" INTEGER NOT NULL,
    "supplierProductId" INTEGER,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "thumbnail" TEXT,
    "images" JSONB NOT NULL DEFAULT '[]',
    "variants" JSONB NOT NULL DEFAULT '[]',
    "details" TEXT,
    "cost" INTEGER NOT NULL,
    "suggestedPrice" INTEGER,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "inStock" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT,
    "videoUrl" TEXT,
    "imageVersion" TEXT,
    "supplierUpdatedAt" TIMESTAMP(3),
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DropshippingBdCatalogItem_pkey" PRIMARY KEY ("productCode")
);
CREATE INDEX "DropshippingBdCatalogItem_category_idx" ON "DropshippingBdCatalogItem"("category");
CREATE INDEX "DropshippingBdCatalogItem_available_inStock_idx" ON "DropshippingBdCatalogItem"("available", "inStock");

CREATE TABLE "DropshippingBdProductLink" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productCode" INTEGER NOT NULL,
    "supplierProductId" INTEGER,
    "supplierName" TEXT NOT NULL,
    "costPrice" INTEGER NOT NULL,
    "suggestedPrice" INTEGER,
    "priceLocked" BOOLEAN NOT NULL DEFAULT false,
    "hiddenBySync" BOOLEAN NOT NULL DEFAULT false,
    "syncStatus" TEXT NOT NULL DEFAULT 'OK',
    "lastError" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "importedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DropshippingBdProductLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DropshippingBdProductLink_productId_key" ON "DropshippingBdProductLink"("productId");
CREATE UNIQUE INDEX "DropshippingBdProductLink_productCode_key" ON "DropshippingBdProductLink"("productCode");
CREATE INDEX "DropshippingBdProductLink_syncStatus_idx" ON "DropshippingBdProductLink"("syncStatus");
ALTER TABLE "DropshippingBdProductLink" ADD CONSTRAINT "DropshippingBdProductLink_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DropshippingBdVariantLink" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "supplierVariantId" INTEGER NOT NULL,
    "attribute" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "productVariantId" TEXT,
    CONSTRAINT "DropshippingBdVariantLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DropshippingBdVariantLink_productVariantId_key" ON "DropshippingBdVariantLink"("productVariantId");
CREATE UNIQUE INDEX "DropshippingBdVariantLink_linkId_supplierVariantId_key" ON "DropshippingBdVariantLink"("linkId", "supplierVariantId");
ALTER TABLE "DropshippingBdVariantLink" ADD CONSTRAINT "DropshippingBdVariantLink_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "DropshippingBdProductLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DropshippingBdOrder" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENDING',
    "supplierOrderId" TEXT,
    "supplierStatus" TEXT,
    "supplierStatusCode" INTEGER,
    "review" TEXT,
    "courier" TEXT,
    "trackingId" TEXT,
    "trackingUrl" TEXT,
    "cityId" INTEGER,
    "subCityId" INTEGER,
    "totalSent" INTEGER,
    "attentionReason" TEXT,
    "lastError" TEXT,
    "sentById" TEXT,
    "sentAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DropshippingBdOrder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DropshippingBdOrder_orderId_key" ON "DropshippingBdOrder"("orderId");
CREATE UNIQUE INDEX "DropshippingBdOrder_supplierOrderId_key" ON "DropshippingBdOrder"("supplierOrderId");
CREATE INDEX "DropshippingBdOrder_status_idx" ON "DropshippingBdOrder"("status");
ALTER TABLE "DropshippingBdOrder" ADD CONSTRAINT "DropshippingBdOrder_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DropshippingBdEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "productCode" INTEGER,
    "productId" TEXT,
    "orderId" TEXT,
    "actorId" TEXT,
    "actorName" TEXT,
    "message" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DropshippingBdEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DropshippingBdEvent_type_createdAt_idx" ON "DropshippingBdEvent"("type", "createdAt");
CREATE INDEX "DropshippingBdEvent_createdAt_idx" ON "DropshippingBdEvent"("createdAt");

CREATE TABLE "DropshippingBdApiCall" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DropshippingBdApiCall_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DropshippingBdApiCall_at_idx" ON "DropshippingBdApiCall"("at");
