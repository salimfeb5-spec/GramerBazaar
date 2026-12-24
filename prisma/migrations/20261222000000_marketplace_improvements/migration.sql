-- Marketplace improvements: Bengali category names, the "Miscellaneous" main category,
-- staff order notifications and 3-day email reminders. Additive only; safe to re-run.

ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "nameBn" TEXT;

-- "Miscellaneous" (বিবিধ), no subcategories. Only created when no category has that slug or name.
INSERT INTO "Category" ("id", "name", "slug", "nameBn", "createdAt", "isFeatured")
SELECT 'cat-miscellaneous', 'Miscellaneous', 'miscellaneous', 'বিবিধ', CURRENT_TIMESTAMP, false
WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "slug" = 'miscellaneous' OR lower("name") = 'miscellaneous');

-- One row per confirmed order and Master Admin / Sub-Admin (no duplicate notifications).
CREATE TABLE IF NOT EXISTS "StaffOrderNotification" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StaffOrderNotification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "StaffOrderNotification_orderId_userId_key" ON "StaffOrderNotification"("orderId", "userId");
CREATE INDEX IF NOT EXISTS "StaffOrderNotification_status_updatedAt_idx" ON "StaffOrderNotification"("status", "updatedAt");
CREATE INDEX IF NOT EXISTS "StaffOrderNotification_userId_idx" ON "StaffOrderNotification"("userId");
DO $$ BEGIN
  ALTER TABLE "StaffOrderNotification" ADD CONSTRAINT "StaffOrderNotification_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "StaffOrderNotification" ADD CONSTRAINT "StaffOrderNotification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Email reminders every 3 days: one row per person, audience and 3-day cycle.
CREATE TABLE IF NOT EXISTS "EmailReminderLog" (
    "id" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cycleKey" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EmailReminderLog_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "EmailReminderLog_audience_userId_cycleKey_key" ON "EmailReminderLog"("audience", "userId", "cycleKey");
CREATE INDEX IF NOT EXISTS "EmailReminderLog_audience_status_sentAt_idx" ON "EmailReminderLog"("audience", "status", "sentAt");
CREATE INDEX IF NOT EXISTS "EmailReminderLog_userId_idx" ON "EmailReminderLog"("userId");
DO $$ BEGIN
  ALTER TABLE "EmailReminderLog" ADD CONSTRAINT "EmailReminderLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
