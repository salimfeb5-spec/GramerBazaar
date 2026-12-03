CREATE TABLE "MarketingEmail" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "campaign" TEXT NOT NULL,
  "deduplicationKey" TEXT NOT NULL,
  "recipientEmail" TEXT NOT NULL,
  "providerEmailId" TEXT,
  "acceptedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MarketingEmail_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MarketingEmail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MarketingEmail_deduplicationKey_key" ON "MarketingEmail"("deduplicationKey");
CREATE UNIQUE INDEX "MarketingEmail_providerEmailId_key" ON "MarketingEmail"("providerEmailId");
CREATE INDEX "MarketingEmail_userId_acceptedAt_idx" ON "MarketingEmail"("userId", "acceptedAt");
CREATE INDEX "MarketingEmail_campaign_acceptedAt_idx" ON "MarketingEmail"("campaign", "acceptedAt");

CREATE TABLE "MarketingEmailEvent" (
  "id" TEXT NOT NULL,
  "marketingEmailId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MarketingEmailEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MarketingEmailEvent_marketingEmailId_fkey" FOREIGN KEY ("marketingEmailId") REFERENCES "MarketingEmail"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MarketingEmailEvent_marketingEmailId_type_idx" ON "MarketingEmailEvent"("marketingEmailId", "type");
CREATE INDEX "MarketingEmailEvent_type_occurredAt_idx" ON "MarketingEmailEvent"("type", "occurredAt");
