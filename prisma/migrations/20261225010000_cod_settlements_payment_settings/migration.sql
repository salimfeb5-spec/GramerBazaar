-- Cash on Delivery settlements (courier payments to GramerBazaar) and future payment-gateway settings.
-- Additive only: new tables; no existing order, payout or setting is changed.

CREATE TABLE "CodSettlement" (
    "id" TEXT NOT NULL,
    "courier" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "settledAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECORDED',
    "totalCollected" DECIMAL(12,2) NOT NULL,
    "totalCharges" DECIMAL(12,2) NOT NULL,
    "totalReceived" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "voidedLines" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CodSettlement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CodSettlement_courier_reference_key" ON "CodSettlement"("courier", "reference");
CREATE INDEX "CodSettlement_status_createdAt_idx" ON "CodSettlement"("status", "createdAt");

CREATE TABLE "CodSettlementLine" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "expectedAmount" DECIMAL(12,2) NOT NULL,
    "amountCollected" DECIMAL(12,2) NOT NULL,
    "courierCharges" DECIMAL(12,2) NOT NULL,
    "amountReceived" DECIMAL(12,2) NOT NULL,
    "accountedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CodSettlementLine_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CodSettlementLine_orderId_key" ON "CodSettlementLine"("orderId");
CREATE INDEX "CodSettlementLine_settlementId_idx" ON "CodSettlementLine"("settlementId");
ALTER TABLE "CodSettlementLine" ADD CONSTRAINT "CodSettlementLine_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "CodSettlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CodSettlementLine" ADD CONSTRAINT "CodSettlementLine_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PaymentGatewaySettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "bkashEnabled" BOOLEAN NOT NULL DEFAULT false,
    "bkashMode" TEXT NOT NULL DEFAULT 'SANDBOX',
    "bkashMerchantNumber" TEXT,
    "bkashMerchantStatus" TEXT NOT NULL DEFAULT 'NOT_APPLIED',
    "sslcommerzEnabled" BOOLEAN NOT NULL DEFAULT false,
    "sslcommerzMode" TEXT NOT NULL DEFAULT 'SANDBOX',
    "sslcommerzMerchantStatus" TEXT NOT NULL DEFAULT 'NOT_APPLIED',
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaymentGatewaySettings_pkey" PRIMARY KEY ("id")
);
