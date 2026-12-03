-- AlterTable
ALTER TABLE "SocialPost" ADD COLUMN "lastErrorKind" TEXT,
ADD COLUMN "nextAttemptAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SocialWorkerLease" (
    "name" TEXT NOT NULL,
    "holderId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialWorkerLease_pkey" PRIMARY KEY ("name")
);
