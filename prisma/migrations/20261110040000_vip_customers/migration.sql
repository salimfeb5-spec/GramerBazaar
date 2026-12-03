ALTER TABLE "User" ADD COLUMN "vipGrantedAt" TIMESTAMP(3);

UPDATE "User" u SET "vipGrantedAt" = CURRENT_TIMESTAMP
WHERE u."role" = 'CUSTOMER'
AND (
  SELECT COUNT(*) FROM "Order" o
  WHERE o."userId" = u."id"
    AND o."paymentStatus" = 'PAID'
    AND o."status" IN ('DELIVERED', 'RETURN_WINDOW_ACTIVE', 'PAYOUT_READY', 'PAID_OUT', 'COMPLETED')
    AND NOT EXISTS (
      SELECT 1 FROM "ReturnCase" c
      JOIN "StripeRefundRecord" r ON r."caseId" = c."id"
      WHERE c."orderId" = o."id" AND r."status" = 'succeeded'
    )
    AND NOT EXISTS (
      SELECT 1 FROM "DeliveryDispute" d
      JOIN "DeliveryDisputeRefund" r ON r."disputeId" = d."id"
      WHERE d."orderId" = o."id" AND r."status" = 'succeeded'
    )
) >= 5;
