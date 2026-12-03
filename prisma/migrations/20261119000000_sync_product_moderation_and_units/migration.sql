-- Brings the migration history in line with the production database.
-- These objects were created directly in the database (outside Prisma Migrate) and
-- were captured by `prisma db pull`. Every statement is idempotent, so this is a
-- no-op on production and creates the same structure on a fresh database.

-- 1. Product moderation statuses
ALTER TYPE "ProductStatus" ADD VALUE IF NOT EXISTS 'HIDDEN';
ALTER TYPE "ProductStatus" ADD VALUE IF NOT EXISTS 'SUSPENDED';

-- 2. Product moderation metadata
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "hiddenAt" TIMESTAMP(3);
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "hiddenBy" TEXT;
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "hiddenReason" TEXT;
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "hiddenFromStatus" "ProductStatus";

-- 3. Moderation audit log
CREATE TABLE IF NOT EXISTS "ProductModerationAudit" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "vendorId" TEXT,
    "vendorName" TEXT,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "reason" TEXT,
    "adminId" TEXT NOT NULL,
    "adminName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductModerationAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ProductModerationAudit_createdAt_idx" ON "ProductModerationAudit"("createdAt");
CREATE INDEX IF NOT EXISTS "ProductModerationAudit_productId_createdAt_idx" ON "ProductModerationAudit"("productId", "createdAt");
CREATE INDEX IF NOT EXISTS "ProductModerationAudit_vendorId_createdAt_idx" ON "ProductModerationAudit"("vendorId", "createdAt");

-- 4. Shipping units: production columns are nullable with lowercase defaults.
--    Application code normalizes NULL / any case to cm and g (see src/lib/easypost-shipping.ts).
ALTER TABLE "Product" ALTER COLUMN "lengthUnit" DROP NOT NULL;
ALTER TABLE "Product" ALTER COLUMN "widthUnit" DROP NOT NULL;
ALTER TABLE "Product" ALTER COLUMN "heightUnit" DROP NOT NULL;
ALTER TABLE "Product" ALTER COLUMN "weightUnit" DROP NOT NULL;
ALTER TABLE "Product" ALTER COLUMN "lengthUnit" SET DEFAULT 'cm';
ALTER TABLE "Product" ALTER COLUMN "widthUnit" SET DEFAULT 'cm';
ALTER TABLE "Product" ALTER COLUMN "heightUnit" SET DEFAULT 'cm';
ALTER TABLE "Product" ALTER COLUMN "weightUnit" SET DEFAULT 'g';
