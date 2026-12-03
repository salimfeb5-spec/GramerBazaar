CREATE TYPE "NotificationType" AS ENUM (
  'NEW_ORDER',
  'ORDER_CANCELLED',
  'RETURN_REQUEST',
  'RETURN_APPROVED',
  'RETURN_REJECTED',
  'PAYMENT_RECEIVED',
  'ADMIN_MESSAGE'
);

ALTER TABLE "Notification" RENAME COLUMN "body" TO "message";
ALTER TABLE "Notification" ADD COLUMN "type" "NotificationType" NOT NULL DEFAULT 'ADMIN_MESSAGE';
ALTER TABLE "Notification" ADD COLUMN "isRead" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Notification" SET "isRead" = true WHERE "readAt" IS NOT NULL;
ALTER TABLE "Notification" DROP COLUMN "readAt";
CREATE INDEX "Notification_userId_isRead_createdAt_idx" ON "Notification"("userId", "isRead", "createdAt");

CREATE TABLE "VendorOrderEmailDelivery" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "vendorId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VendorOrderEmailDelivery_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VendorOrderEmailDelivery_orderId_vendorId_key" ON "VendorOrderEmailDelivery"("orderId", "vendorId");
CREATE INDEX "VendorOrderEmailDelivery_status_updatedAt_idx" ON "VendorOrderEmailDelivery"("status", "updatedAt");
ALTER TABLE "VendorOrderEmailDelivery" ADD CONSTRAINT "VendorOrderEmailDelivery_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VendorOrderEmailDelivery" ADD CONSTRAINT "VendorOrderEmailDelivery_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
