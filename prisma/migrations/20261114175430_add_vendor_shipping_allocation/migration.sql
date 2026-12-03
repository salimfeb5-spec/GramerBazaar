-- Create VendorShippingAllocation table for per-vendor shipping cost tracking
CREATE TABLE "VendorShippingAllocation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "orderId" TEXT NOT NULL,
  "vendorId" TEXT NOT NULL,
  "shippingCost" DECIMAL(12,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VendorShippingAllocation_orderId_fkey" 
    FOREIGN KEY ("orderId") 
    REFERENCES "Order"("id") ON DELETE CASCADE,
  CONSTRAINT "VendorShippingAllocation_vendorId_fkey" 
    FOREIGN KEY ("vendorId") 
    REFERENCES "Vendor"("id") ON DELETE RESTRICT
);

-- Create unique index to ensure one allocation per order/vendor pair
CREATE UNIQUE INDEX "VendorShippingAllocation_orderId_vendorId_key" 
  ON "VendorShippingAllocation"("orderId", "vendorId");

-- Create index for querying allocations by order
CREATE INDEX "VendorShippingAllocation_orderId_idx" 
  ON "VendorShippingAllocation"("orderId");
