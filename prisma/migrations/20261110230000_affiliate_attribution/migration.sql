CREATE TABLE "AffiliateAttribution" (
  "id" TEXT NOT NULL,
  "orderItemId" TEXT NOT NULL,
  "affiliateId" TEXT NOT NULL,
  "linkId" TEXT,
  "clickedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "commissionPercent" DECIMAL(5,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AffiliateAttribution_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AffiliateAttribution_period_check" CHECK ("expiresAt" > "clickedAt"),
  CONSTRAINT "AffiliateAttribution_percent_check" CHECK ("commissionPercent" >= 0 AND "commissionPercent" <= 100),
  CONSTRAINT "AffiliateAttribution_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AffiliateAttribution_affiliateId_fkey" FOREIGN KEY ("affiliateId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AffiliateAttribution_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "AffiliateLink"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AffiliateAttribution_orderItemId_key" ON "AffiliateAttribution"("orderItemId");
CREATE INDEX "AffiliateAttribution_affiliateId_createdAt_idx" ON "AffiliateAttribution"("affiliateId", "createdAt");
