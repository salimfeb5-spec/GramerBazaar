-- ResellAPI.com supplier integration (read-only product data): settings, catalog copy, product/variant
-- links, history and the API call log. Additive only: new tables; no existing table or data is changed.

CREATE TABLE "ResellapiSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "markupPercent" INTEGER NOT NULL DEFAULT 25,
    "defaultVendorId" TEXT,
    "inStockQuantity" INTEGER NOT NULL DEFAULT 20,
    "catalogNextPage" INTEGER NOT NULL DEFAULT 1,
    "catalogTotal" INTEGER,
    "catalogPassStartedAt" TIMESTAMP(3),
    "catalogFullSyncAt" TIMESTAMP(3),
    "lastCatalogSyncAt" TIMESTAMP(3),
    "lastChangesSyncAt" TIMESTAMP(3),
    "lastDetailSyncAt" TIMESTAMP(3),
    "lastConnectionOkAt" TIMESTAMP(3),
    "lastConnectionError" TEXT,
    "lastError" TEXT,
    "subscriptionActive" BOOLEAN,
    "subscriptionPlan" TEXT,
    "subscriptionExpiresAt" TIMESTAMP(3),
    "fieldReport" JSONB,
    "sources" JSONB,
    "categories" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ResellapiSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ResellapiCatalogItem" (
    "slug" TEXT NOT NULL,
    "supplierId" TEXT,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "categorySlug" TEXT,
    "source" TEXT,
    "sourceSlug" TEXT,
    "sourceProductId" TEXT,
    "cost" INTEGER,
    "suggestedPrice" INTEGER,
    "inStock" BOOLEAN,
    "stock" INTEGER,
    "status" TEXT,
    "images" JSONB NOT NULL DEFAULT '[]',
    "variants" JSONB NOT NULL DEFAULT '[]',
    "description" TEXT,
    "supplierUpdatedAt" TIMESTAMP(3),
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ResellapiCatalogItem_pkey" PRIMARY KEY ("slug")
);
CREATE INDEX "ResellapiCatalogItem_sourceSlug_idx" ON "ResellapiCatalogItem"("sourceSlug");
CREATE INDEX "ResellapiCatalogItem_category_idx" ON "ResellapiCatalogItem"("category");

CREATE TABLE "ResellapiProductLink" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "supplierId" TEXT,
    "source" TEXT,
    "sourceSlug" TEXT,
    "sourceProductId" TEXT,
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
    CONSTRAINT "ResellapiProductLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ResellapiProductLink_productId_key" ON "ResellapiProductLink"("productId");
CREATE UNIQUE INDEX "ResellapiProductLink_slug_key" ON "ResellapiProductLink"("slug");
CREATE INDEX "ResellapiProductLink_syncStatus_idx" ON "ResellapiProductLink"("syncStatus");
CREATE INDEX "ResellapiProductLink_sourceSlug_idx" ON "ResellapiProductLink"("sourceSlug");
ALTER TABLE "ResellapiProductLink" ADD CONSTRAINT "ResellapiProductLink_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ResellapiVariantLink" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "variantKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "costPrice" INTEGER,
    "productVariantId" TEXT,
    CONSTRAINT "ResellapiVariantLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ResellapiVariantLink_productVariantId_key" ON "ResellapiVariantLink"("productVariantId");
CREATE UNIQUE INDEX "ResellapiVariantLink_linkId_variantKey_key" ON "ResellapiVariantLink"("linkId", "variantKey");
ALTER TABLE "ResellapiVariantLink" ADD CONSTRAINT "ResellapiVariantLink_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "ResellapiProductLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ResellapiEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "slug" TEXT,
    "productId" TEXT,
    "actorId" TEXT,
    "actorName" TEXT,
    "message" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ResellapiEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ResellapiEvent_type_createdAt_idx" ON "ResellapiEvent"("type", "createdAt");
CREATE INDEX "ResellapiEvent_createdAt_idx" ON "ResellapiEvent"("createdAt");

CREATE TABLE "ResellapiApiCall" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ResellapiApiCall_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ResellapiApiCall_at_idx" ON "ResellapiApiCall"("at");
