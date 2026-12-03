-- AlterTable
ALTER TABLE "SocialCampaign" ADD COLUMN "spend" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "SocialPostMetric" ADD COLUMN "unavailable" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "SocialPostMetric_capturedAt_idx" ON "SocialPostMetric"("capturedAt");
