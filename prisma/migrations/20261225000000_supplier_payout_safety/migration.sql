-- Supplier payout safety: snapshot of supplier source and unit cost on new order items.
-- Additive and nullable: existing order items, orders and payouts are not changed.
ALTER TABLE "OrderItem" ADD COLUMN "supplierSource" TEXT;
ALTER TABLE "OrderItem" ADD COLUMN "supplierUnitCost" DECIMAL(12,2);
