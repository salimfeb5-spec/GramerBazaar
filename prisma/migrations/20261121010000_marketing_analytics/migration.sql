-- First-party analytics, source attribution, push subscriptions, marketing campaigns,
-- customer secondary notification email. Idempotent.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "secondaryNotificationEmail" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "secondaryNotificationEmailVerifiedAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "analyticsVisitorId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "analyticsVisitId" TEXT;

CREATE TABLE IF NOT EXISTS "AnalyticsVisitor" (
  "id" TEXT NOT NULL,
  "userId" TEXT,
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "visitCount" INTEGER NOT NULL DEFAULT 0,
  "pageViews" INTEGER NOT NULL DEFAULT 0,
  "firstSource" TEXT NOT NULL,
  "lastSource" TEXT NOT NULL,
  "landingPage" TEXT,
  "lastProductId" TEXT,
  "lastProductViewedAt" TIMESTAMP(3),
  "orders" INTEGER NOT NULL DEFAULT 0,
  "revenue" DECIMAL(12,2) NOT NULL DEFAULT 0,
  CONSTRAINT "AnalyticsVisitor_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "AnalyticsVisitor_userId_idx" ON "AnalyticsVisitor"("userId");
CREATE INDEX IF NOT EXISTS "AnalyticsVisitor_lastSeenAt_idx" ON "AnalyticsVisitor"("lastSeenAt");
CREATE INDEX IF NOT EXISTS "AnalyticsVisitor_firstSource_idx" ON "AnalyticsVisitor"("firstSource");

CREATE TABLE IF NOT EXISTS "AnalyticsVisit" (
  "id" TEXT NOT NULL,
  "visitorId" TEXT NOT NULL,
  "userId" TEXT,
  "source" TEXT NOT NULL,
  "medium" TEXT NOT NULL,
  "campaign" TEXT,
  "referrerHost" TEXT,
  "landingPage" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "pageViews" INTEGER NOT NULL DEFAULT 0,
  "converted" BOOLEAN NOT NULL DEFAULT false,
  "orderCount" INTEGER NOT NULL DEFAULT 0,
  "revenue" DECIMAL(12,2) NOT NULL DEFAULT 0,
  CONSTRAINT "AnalyticsVisit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "AnalyticsVisit_startedAt_idx" ON "AnalyticsVisit"("startedAt");
CREATE INDEX IF NOT EXISTS "AnalyticsVisit_source_startedAt_idx" ON "AnalyticsVisit"("source", "startedAt");
CREATE INDEX IF NOT EXISTS "AnalyticsVisit_visitorId_lastActivityAt_idx" ON "AnalyticsVisit"("visitorId", "lastActivityAt");

CREATE TABLE IF NOT EXISTS "AnalyticsEvent" (
  "id" TEXT NOT NULL,
  "visitorId" TEXT NOT NULL,
  "visitId" TEXT,
  "userId" TEXT,
  "type" TEXT NOT NULL,
  "path" TEXT,
  "productId" TEXT,
  "vendorId" TEXT,
  "orderId" TEXT,
  "value" DECIMAL(12,2),
  "source" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AnalyticsEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "AnalyticsEvent_type_createdAt_idx" ON "AnalyticsEvent"("type", "createdAt");
CREATE INDEX IF NOT EXISTS "AnalyticsEvent_visitorId_createdAt_idx" ON "AnalyticsEvent"("visitorId", "createdAt");
CREATE INDEX IF NOT EXISTS "AnalyticsEvent_productId_type_createdAt_idx" ON "AnalyticsEvent"("productId", "type", "createdAt");
CREATE INDEX IF NOT EXISTS "AnalyticsEvent_userId_type_createdAt_idx" ON "AnalyticsEvent"("userId", "type", "createdAt");

CREATE TABLE IF NOT EXISTS "PushSubscription" (
  "id" TEXT NOT NULL,
  "endpoint" TEXT NOT NULL,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "userId" TEXT,
  "visitorId" TEXT,
  "userAgent" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSentAt" TIMESTAMP(3),
  "failureCount" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");
CREATE INDEX IF NOT EXISTS "PushSubscription_userId_idx" ON "PushSubscription"("userId");

CREATE TABLE IF NOT EXISTS "MarketingCampaign" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "audience" TEXT NOT NULL,
  "frequency" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "ctaLabel" TEXT,
  "ctaUrl" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "nextRunAt" TIMESTAMP(3),
  "lastRunAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MarketingCampaign_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "MarketingCampaign_enabled_nextRunAt_idx" ON "MarketingCampaign"("enabled", "nextRunAt");

CREATE TABLE IF NOT EXISTS "MarketingCampaignRun" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "runKey" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'RUNNING',
  "cursor" TEXT,
  "emailsSent" INTEGER NOT NULL DEFAULT 0,
  "pushSent" INTEGER NOT NULL DEFAULT 0,
  "skipped" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  CONSTRAINT "MarketingCampaignRun_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MarketingCampaignRun_campaignId_runKey_key" ON "MarketingCampaignRun"("campaignId", "runKey");
DO $$ BEGIN
  ALTER TABLE "MarketingCampaignRun" ADD CONSTRAINT "MarketingCampaignRun_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
