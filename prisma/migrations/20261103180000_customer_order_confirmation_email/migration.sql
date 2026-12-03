CREATE TABLE "CustomerOrderEmailDelivery" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerOrderEmailDelivery_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrderEmailActivity" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "vendorId" TEXT,
    "userId" TEXT,
    "emailType" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "OrderEmailActivity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CustomerOrderEmailDelivery_orderId_key" ON "CustomerOrderEmailDelivery"("orderId");
CREATE INDEX "CustomerOrderEmailDelivery_status_updatedAt_idx" ON "CustomerOrderEmailDelivery"("status", "updatedAt");
CREATE INDEX "OrderEmailActivity_orderId_createdAt_idx" ON "OrderEmailActivity"("orderId", "createdAt");
CREATE INDEX "OrderEmailActivity_emailType_status_createdAt_idx" ON "OrderEmailActivity"("emailType", "status", "createdAt");

ALTER TABLE "CustomerOrderEmailDelivery" ADD CONSTRAINT "CustomerOrderEmailDelivery_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrderEmailActivity" ADD CONSTRAINT "OrderEmailActivity_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrderEmailActivity" ADD CONSTRAINT "OrderEmailActivity_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OrderEmailActivity" ADD CONSTRAINT "OrderEmailActivity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
