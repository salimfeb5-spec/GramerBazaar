ALTER TYPE "AccountTokenPurpose" ADD VALUE 'EMAIL_CHANGE';

ALTER TABLE "User"
  ADD COLUMN "firstName" TEXT,
  ADD COLUMN "lastName" TEXT,
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "about" TEXT,
  ADD COLUMN "imageData" BYTEA,
  ADD COLUMN "imageType" TEXT;

ALTER TABLE "AccountToken"
  ADD COLUMN "pendingEmail" TEXT;

ALTER TABLE "Vendor"
  ADD COLUMN "addressLine2" TEXT,
  ADD COLUMN "postalCode" TEXT;
