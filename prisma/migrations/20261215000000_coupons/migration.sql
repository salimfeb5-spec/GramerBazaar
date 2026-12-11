-- Admin → Coupon (5 slots) and the coupon used on an order. Additive only.
CREATE TABLE IF NOT EXISTS "Coupon" (
    "slot" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "codeKey" TEXT NOT NULL,
    "percent" DECIMAL(5,2) NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("slot"),
    CONSTRAINT "Coupon_slot_range" CHECK ("slot" BETWEEN 1 AND 5),
    CONSTRAINT "Coupon_percent_range" CHECK ("percent" >= 0 AND "percent" <= 100)
);
CREATE UNIQUE INDEX IF NOT EXISTS "Coupon_codeKey_key" ON "Coupon"("codeKey");
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "couponCode" TEXT;
