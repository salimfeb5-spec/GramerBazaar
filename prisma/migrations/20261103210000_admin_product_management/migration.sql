ALTER TABLE "Product"
  ADD COLUMN "brand" TEXT,
  ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "adminModifiedAt" TIMESTAMP(3),
  ADD COLUMN "adminModifiedById" TEXT;

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_adminModifiedById_fkey"
  FOREIGN KEY ("adminModifiedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
