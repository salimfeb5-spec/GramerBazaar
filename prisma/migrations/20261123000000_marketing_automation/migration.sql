-- Social Auto Post (X / Twitter platform, auto-post flag, skip log), weekly vendor engagement emails,
-- customer review requests and the vendor join page (pre-account email codes, one-time sign-in token).

-- AlterEnum
ALTER TYPE "SocialProvider" ADD VALUE IF NOT EXISTS 'X';
ALTER TYPE "SocialPlatform" ADD VALUE IF NOT EXISTS 'X';
ALTER TYPE "AccountTokenPurpose" ADD VALUE IF NOT EXISTS 'VENDOR_JOIN_SIGNIN';

-- AlterTable
ALTER TABLE "SocialPost" ADD COLUMN IF NOT EXISTS "autoPost" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "engagementEmailsEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "lastEngagementEmailAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "reviewRequestEmailsEnabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SocialPost_autoPost_status_idx" ON "SocialPost"("autoPost", "status");

-- CreateTable
CREATE TABLE IF NOT EXISTS "SocialAutoPostSkip" (
    "productId" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "reason" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAutoPostSkip_pkey" PRIMARY KEY ("productId","platform")
);

CREATE TABLE IF NOT EXISTS "VendorEngagementEmail" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "productCount" INTEGER NOT NULL,
    "trackingId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedAt" TIMESTAMP(3),
    "clickedAt" TIMESTAMP(3),

    CONSTRAINT "VendorEngagementEmail_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ReviewRequest" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "trackingId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "recipients" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sentAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    "clickedAt" TIMESTAMP(3),
    "usedAt" TIMESTAMP(3),
    "reviewsSubmitted" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PendingEmailCode" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingEmailCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "VendorEngagementEmail_trackingId_key" ON "VendorEngagementEmail"("trackingId");
CREATE INDEX IF NOT EXISTS "VendorEngagementEmail_vendorId_sentAt_idx" ON "VendorEngagementEmail"("vendorId", "sentAt");
CREATE INDEX IF NOT EXISTS "VendorEngagementEmail_sentAt_idx" ON "VendorEngagementEmail"("sentAt");
CREATE UNIQUE INDEX IF NOT EXISTS "ReviewRequest_orderId_key" ON "ReviewRequest"("orderId");
CREATE UNIQUE INDEX IF NOT EXISTS "ReviewRequest_tokenHash_key" ON "ReviewRequest"("tokenHash");
CREATE UNIQUE INDEX IF NOT EXISTS "ReviewRequest_trackingId_key" ON "ReviewRequest"("trackingId");
CREATE INDEX IF NOT EXISTS "ReviewRequest_status_createdAt_idx" ON "ReviewRequest"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "ReviewRequest_userId_idx" ON "ReviewRequest"("userId");
CREATE INDEX IF NOT EXISTS "PendingEmailCode_email_purpose_createdAt_idx" ON "PendingEmailCode"("email", "purpose", "createdAt");

-- AddForeignKey
ALTER TABLE "SocialAutoPostSkip" ADD CONSTRAINT "SocialAutoPostSkip_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VendorEngagementEmail" ADD CONSTRAINT "VendorEngagementEmail_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReviewRequest" ADD CONSTRAINT "ReviewRequest_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReviewRequest" ADD CONSTRAINT "ReviewRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
