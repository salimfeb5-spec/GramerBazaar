-- CJ Steps 3-6: order fulfillment, tracking, job queue, emergency stop. CJ tables only. Idempotent.

ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "emergencyStop" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "emergencyStopAt" TIMESTAMP(3);
ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "emergencyStopReason" TEXT;
ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "workerLeaseUntil" TIMESTAMP(3);
ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "workerLeaseId" TEXT;
ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "lastWorkerRunAt" TIMESTAMP(3);
ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "lastWebhookAt" TIMESTAMP(3);
ALTER TABLE "CjConnection" ADD COLUMN IF NOT EXISTS "lastCronAt" TIMESTAMP(3);

ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "productCost" DECIMAL(12,2);
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "shippingCost" DECIMAL(12,2);
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "estimatedCost" DECIMAL(12,2);
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "shipmentOrderId" TEXT;
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "lineItems" JSONB;
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "trackingProvider" TEXT;
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "lastMileCarrier" TEXT;
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "payStartedAt" TIMESTAMP(3);
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "shippedAt" TIMESTAMP(3);
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "deliveredAt" TIMESTAMP(3);
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "cancelledById" TEXT;
ALTER TABLE "CjOrder" ADD COLUMN IF NOT EXISTS "attentionReason" TEXT;
ALTER TABLE "CjProductLink" ADD COLUMN IF NOT EXISTS "salesPaused" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "CjOrder_status_lastSyncedAt_idx" ON "CjOrder"("status", "lastSyncedAt");

ALTER TABLE "CjOrder" DROP CONSTRAINT IF EXISTS "CjOrder_status_check";
ALTER TABLE "CjOrder" ADD CONSTRAINT "CjOrder_status_check" CHECK ("status" IN ('QUEUED', 'CREATING', 'CREATED', 'APPROVED', 'PAYING', 'PAY_UNCONFIRMED', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'NEEDS_ATTENTION'));
-- Money can only leave after an admin approval and an admin pay click (Phase 1 rule, enforced in the database too).
ALTER TABLE "CjOrder" DROP CONSTRAINT IF EXISTS "CjOrder_pay_requires_approval_check";
ALTER TABLE "CjOrder" ADD CONSTRAINT "CjOrder_pay_requires_approval_check" CHECK ("payStartedAt" IS NULL OR "approvedAt" IS NOT NULL);
ALTER TABLE "CjOrder" DROP CONSTRAINT IF EXISTS "CjOrder_paid_by_admin_check";
ALTER TABLE "CjOrder" ADD CONSTRAINT "CjOrder_paid_by_admin_check" CHECK ("paidAt" IS NULL OR "paidById" IS NOT NULL);

CREATE TABLE IF NOT EXISTS "CjJob" (
  "id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "dedupeKey" TEXT,
  "payload" JSONB,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedUntil" TIMESTAMP(3),
  "lastError" TEXT,
  "result" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "finishedAt" TIMESTAMP(3),
  CONSTRAINT "CjJob_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CjJob_status_check" CHECK ("status" IN ('PENDING', 'RUNNING', 'DONE', 'FAILED', 'DEAD', 'CANCELLED')),
  CONSTRAINT "CjJob_attempts_check" CHECK ("attempts" >= 0 AND "maxAttempts" BETWEEN 1 AND 20)
);
CREATE INDEX IF NOT EXISTS "CjJob_status_runAt_idx" ON "CjJob"("status", "runAt");
CREATE INDEX IF NOT EXISTS "CjJob_type_status_idx" ON "CjJob"("type", "status");
-- At most one open (PENDING/RUNNING) job per dedupe key. Not representable in Prisma: kept in SQL only.
CREATE UNIQUE INDEX IF NOT EXISTS "CjJob_open_dedupeKey_key" ON "CjJob"("dedupeKey") WHERE "status" IN ('PENDING', 'RUNNING') AND "dedupeKey" IS NOT NULL;
