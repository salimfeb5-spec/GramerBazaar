CREATE TABLE "DeliveryDisputeAffiliateAllocation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "refundId" TEXT NOT NULL,
  "earningId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  CONSTRAINT "DeliveryDisputeAffiliateAllocation_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "DeliveryDisputeAffiliateAllocation_refund_fkey" FOREIGN KEY ("refundId") REFERENCES "DeliveryDisputeRefund"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DeliveryDisputeAffiliateAllocation_earning_fkey" FOREIGN KEY ("earningId") REFERENCES "AffiliateEarning"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "DeliveryDisputeAffiliateAllocation_refundId_earningId_key" ON "DeliveryDisputeAffiliateAllocation"("refundId", "earningId");
