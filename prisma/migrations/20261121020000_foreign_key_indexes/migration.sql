-- Pre-launch audit: index foreign-key columns used by joins, includes and cascades.
-- PostgreSQL does not index foreign keys automatically. Idempotent.
CREATE INDEX IF NOT EXISTS "OrderItem_orderId_idx" ON "OrderItem"("orderId");
CREATE INDEX IF NOT EXISTS "OrderItem_productId_idx" ON "OrderItem"("productId");
CREATE INDEX IF NOT EXISTS "Product_vendorId_idx" ON "Product"("vendorId");
CREATE INDEX IF NOT EXISTS "Review_productId_idx" ON "Review"("productId");
CREATE INDEX IF NOT EXISTS "Account_userId_idx" ON "Account"("userId");
CREATE INDEX IF NOT EXISTS "Session_userId_idx" ON "Session"("userId");
CREATE INDEX IF NOT EXISTS "CartItem_productId_idx" ON "CartItem"("productId");
CREATE INDEX IF NOT EXISTS "VendorPayout_orderId_idx" ON "VendorPayout"("orderId");
CREATE INDEX IF NOT EXISTS "CommissionRecord_vendorId_idx" ON "CommissionRecord"("vendorId");
CREATE INDEX IF NOT EXISTS "PayoutLog_orderId_idx" ON "PayoutLog"("orderId");
CREATE INDEX IF NOT EXISTS "PayoutLog_vendorId_idx" ON "PayoutLog"("vendorId");
CREATE INDEX IF NOT EXISTS "FinancialLedgerEntry_orderItemId_idx" ON "FinancialLedgerEntry"("orderItemId");
CREATE INDEX IF NOT EXISTS "ReturnCase_orderItemId_idx" ON "ReturnCase"("orderItemId");
CREATE INDEX IF NOT EXISTS "DeliveryDispute_customerId_idx" ON "DeliveryDispute"("customerId");
CREATE INDEX IF NOT EXISTS "WishlistItem_productId_idx" ON "WishlistItem"("productId");
CREATE INDEX IF NOT EXISTS "AffiliateLink_productId_idx" ON "AffiliateLink"("productId");
CREATE INDEX IF NOT EXISTS "AffiliateLink_vendorId_idx" ON "AffiliateLink"("vendorId");
