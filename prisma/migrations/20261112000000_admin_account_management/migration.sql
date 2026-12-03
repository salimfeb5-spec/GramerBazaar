-- AlterTable
ALTER TABLE "User" ADD COLUMN "lastLoginAt" TIMESTAMP(3),
ADD COLUMN "deletedAt" TIMESTAMP(3),
ADD COLUMN "deletedById" TEXT;

-- CreateTable
CREATE TABLE "AdminAccountAudit" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "targetEmail" TEXT,
    "targetRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAccountAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdminAccountAudit_targetId_createdAt_idx" ON "AdminAccountAudit"("targetId", "createdAt");

-- CreateIndex
CREATE INDEX "AdminAccountAudit_actorId_createdAt_idx" ON "AdminAccountAudit"("actorId", "createdAt");
