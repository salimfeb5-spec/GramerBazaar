CREATE TABLE "OrderBillingAddress" (
  "orderId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "addressLine" TEXT NOT NULL,
  "addressLine2" TEXT,
  "city" TEXT NOT NULL,
  "state" TEXT,
  "district" TEXT,
  "postalCode" TEXT,
  "country" TEXT NOT NULL,
  CONSTRAINT "OrderBillingAddress_pkey" PRIMARY KEY ("orderId"),
  CONSTRAINT "OrderBillingAddress_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
