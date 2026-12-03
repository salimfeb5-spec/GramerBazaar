CREATE TYPE "ProductApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

ALTER TABLE "Product"
  ADD COLUMN "vendorPrice" DECIMAL(12,2),
  ADD COLUMN "itemLength" DECIMAL(10,2),
  ADD COLUMN "itemWidth" DECIMAL(10,2),
  ADD COLUMN "itemHeight" DECIMAL(10,2),
  ADD COLUMN "approvalStatus" "ProductApprovalStatus" NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN "rejectionReason" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3);

UPDATE "Product"
SET "approvalStatus" = 'PENDING'
WHERE "isApproved" = false;
