ALTER TABLE "MarketingQueueItem" ADD COLUMN "cartRevisionId" TEXT;
ALTER TABLE "MarketingQueueItem" ADD COLUMN "reminderNumber" INTEGER;
ALTER TABLE "MarketingQueueItem" ADD CONSTRAINT "MarketingQueueItem_cartRevisionId_fkey" FOREIGN KEY ("cartRevisionId") REFERENCES "MarketingCartRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MarketingQueueItem" ADD CONSTRAINT "MarketingQueueItem_reminderNumber_check" CHECK ("reminderNumber" IS NULL OR "reminderNumber" IN (1, 2));
CREATE INDEX "MarketingQueueItem_cartRevisionId_idx" ON "MarketingQueueItem"("cartRevisionId");
