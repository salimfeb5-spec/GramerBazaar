CREATE TABLE "MarketingQueueItem" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "campaign" TEXT NOT NULL,
  "deduplicationKey" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "scheduledAt" TIMESTAMP(3) NOT NULL,
  "reservedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MarketingQueueItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MarketingQueueItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MarketingQueueItem_status_check" CHECK ("status" IN ('QUEUED', 'RESERVED', 'ACCEPTED', 'UNKNOWN', 'CANCELLED')),
  CONSTRAINT "MarketingQueueItem_reservation_check" CHECK (
    ("status" = 'QUEUED' AND "reservedAt" IS NULL AND "finishedAt" IS NULL)
    OR ("status" = 'RESERVED' AND "reservedAt" IS NOT NULL AND "finishedAt" IS NULL)
    OR ("status" IN ('ACCEPTED', 'UNKNOWN') AND "reservedAt" IS NOT NULL AND "finishedAt" IS NOT NULL)
    OR ("status" = 'CANCELLED' AND "finishedAt" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "MarketingQueueItem_deduplicationKey_key" ON "MarketingQueueItem"("deduplicationKey");
CREATE INDEX "MarketingQueueItem_status_scheduledAt_idx" ON "MarketingQueueItem"("status", "scheduledAt");
CREATE INDEX "MarketingQueueItem_userId_reservedAt_idx" ON "MarketingQueueItem"("userId", "reservedAt");
