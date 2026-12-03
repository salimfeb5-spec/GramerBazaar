-- CreateTable
CREATE TABLE "MetaDeletionRequest" (
    "id" TEXT NOT NULL,
    "confirmationCode" TEXT NOT NULL,
    "metaUserHash" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "MetaDeletionRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MetaDeletionRequest_confirmationCode_key" ON "MetaDeletionRequest"("confirmationCode");

-- CreateIndex
CREATE INDEX "MetaDeletionRequest_metaUserHash_idx" ON "MetaDeletionRequest"("metaUserHash");
