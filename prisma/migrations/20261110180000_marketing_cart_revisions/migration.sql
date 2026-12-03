CREATE TABLE "MarketingCartRevision" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  "recoveredAt" TIMESTAMP(3),
  CONSTRAINT "MarketingCartRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MarketingCartRevision_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MarketingCartRevision_userId_createdAt_idx" ON "MarketingCartRevision"("userId", "createdAt");
CREATE INDEX "MarketingCartRevision_closedAt_recoveredAt_createdAt_idx" ON "MarketingCartRevision"("closedAt", "recoveredAt", "createdAt");

CREATE TABLE "MarketingCartState" (
  "userId" TEXT NOT NULL,
  "revisionId" TEXT,
  CONSTRAINT "MarketingCartState_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "MarketingCartState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MarketingCartState_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "MarketingCartRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MarketingCartState_revisionId_key" ON "MarketingCartState"("revisionId");
ALTER TABLE "Order" ADD COLUMN "marketingCartRevisionId" TEXT;
ALTER TABLE "Order" ADD CONSTRAINT "Order_marketingCartRevisionId_fkey" FOREIGN KEY ("marketingCartRevisionId") REFERENCES "MarketingCartRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Order_marketingCartRevisionId_idx" ON "Order"("marketingCartRevisionId");
