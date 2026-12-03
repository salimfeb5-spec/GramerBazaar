ALTER TABLE "Product" ADD COLUMN "shippingIncluded" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "User" ADD COLUMN "themePreference" TEXT NOT NULL DEFAULT 'light';
ALTER TABLE "User" ADD CONSTRAINT "User_themePreference_check" CHECK ("themePreference" IN ('light', 'dark'));

CREATE TABLE "PageVisit" (
  "id" TEXT NOT NULL,
  "visitorId" TEXT NOT NULL,
  "page" TEXT NOT NULL,
  "visitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PageVisit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PageVisit_visitedAt_visitorId_idx" ON "PageVisit"("visitedAt", "visitorId");
CREATE INDEX "PageVisit_visitorId_idx" ON "PageVisit"("visitorId");
