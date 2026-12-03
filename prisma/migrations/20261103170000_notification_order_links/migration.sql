ALTER TABLE "Notification" ADD COLUMN "orderId" TEXT;

CREATE INDEX "Notification_orderId_idx" ON "Notification"("orderId");

ALTER TABLE "Notification"
ADD CONSTRAINT "Notification_orderId_fkey"
FOREIGN KEY ("orderId") REFERENCES "Order"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "Notification" AS notification
SET "orderId" = customer_order.id
FROM "Order" AS customer_order
WHERE notification."orderId" IS NULL
  AND notification.type = 'NEW_ORDER'
  AND POSITION('Order ' || customer_order."orderNumber" || ':' IN notification.message) > 0;
