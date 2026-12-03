CREATE TABLE "AffiliateClickEvent" (
  "id" TEXT NOT NULL,
  "affiliateId" TEXT NOT NULL,
  "linkId" TEXT,
  "clickedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AffiliateClickEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AffiliateClickEvent_period_check" CHECK ("expiresAt" > "clickedAt"),
  CONSTRAINT "AffiliateClickEvent_affiliateId_fkey" FOREIGN KEY ("affiliateId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AffiliateClickEvent_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "AffiliateLink"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "AffiliateClickEvent_affiliateId_clickedAt_idx" ON "AffiliateClickEvent"("affiliateId", "clickedAt");
CREATE INDEX "AffiliateClickEvent_linkId_clickedAt_idx" ON "AffiliateClickEvent"("linkId", "clickedAt");

ALTER TABLE "AffiliateAttribution" ADD COLUMN "clickId" TEXT;
ALTER TABLE "AffiliateAttribution" ADD CONSTRAINT "AffiliateAttribution_clickId_fkey"
  FOREIGN KEY ("clickId") REFERENCES "AffiliateClickEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
