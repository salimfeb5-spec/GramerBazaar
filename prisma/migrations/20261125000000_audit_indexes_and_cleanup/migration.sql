-- Pre-mobile audit (2026-11-24).
-- 1) Indexes on foreign-key columns that had none (Postgres does not index FKs automatically).
--    Speeds up joins/filters on these columns and ON DELETE checks for users, products and vendors.
CREATE INDEX IF NOT EXISTS "ReturnMessage_senderId_idx" ON "ReturnMessage"("senderId");
CREATE INDEX IF NOT EXISTS "CartItem_productVariantId_idx" ON "CartItem"("productVariantId");
CREATE INDEX IF NOT EXISTS "VendorOrderEmailDelivery_vendorId_idx" ON "VendorOrderEmailDelivery"("vendorId");
CREATE INDEX IF NOT EXISTS "OrderEmailActivity_vendorId_idx" ON "OrderEmailActivity"("vendorId");
CREATE INDEX IF NOT EXISTS "OrderEmailActivity_userId_idx" ON "OrderEmailActivity"("userId");
CREATE INDEX IF NOT EXISTS "Product_adminModifiedById_idx" ON "Product"("adminModifiedById");
CREATE INDEX IF NOT EXISTS "SupportMessage_senderId_idx" ON "SupportMessage"("senderId");
CREATE INDEX IF NOT EXISTS "AffiliateAttribution_linkId_idx" ON "AffiliateAttribution"("linkId");
CREATE INDEX IF NOT EXISTS "AffiliateAttribution_clickId_idx" ON "AffiliateAttribution"("clickId");
CREATE INDEX IF NOT EXISTS "DeliveryDisputeAffiliateAllocation_earningId_idx" ON "DeliveryDisputeAffiliateAllocation"("earningId");
CREATE INDEX IF NOT EXISTS "SocialConnection_connectedById_idx" ON "SocialConnection"("connectedById");
CREATE INDEX IF NOT EXISTS "SocialCampaign_createdById_idx" ON "SocialCampaign"("createdById");
CREATE INDEX IF NOT EXISTS "SocialCampaign_affiliateLinkId_idx" ON "SocialCampaign"("affiliateLinkId");
CREATE INDEX IF NOT EXISTS "SocialPost_templateId_idx" ON "SocialPost"("templateId");
CREATE INDEX IF NOT EXISTS "SocialPost_createdById_idx" ON "SocialPost"("createdById");
CREATE INDEX IF NOT EXISTS "SocialPostApproval_actorId_idx" ON "SocialPostApproval"("actorId");
CREATE INDEX IF NOT EXISTS "SocialLink_productId_idx" ON "SocialLink"("productId");
CREATE INDEX IF NOT EXISTS "SocialLink_vendorId_idx" ON "SocialLink"("vendorId");
CREATE INDEX IF NOT EXISTS "SocialPostEvent_actorId_idx" ON "SocialPostEvent"("actorId");
CREATE INDEX IF NOT EXISTS "VendorShippingAllocation_vendorId_idx" ON "VendorShippingAllocation"("vendorId");
CREATE INDEX IF NOT EXISTS "PaymentReversal_paypalDisputeId_idx" ON "PaymentReversal"("paypalDisputeId");
CREATE INDEX IF NOT EXISTS "PaymentReversalAllocation_orderItemId_idx" ON "PaymentReversalAllocation"("orderItemId");
CREATE INDEX IF NOT EXISTS "PaymentAuditEvent_paymentReversalId_idx" ON "PaymentAuditEvent"("paymentReversalId");

-- 2) VendorPayout."externalPayoutReference" was added by 20261119010000_paypal_venmo_checkout but was
--    replaced by "payoutTransactionId" and is not in schema.prisma or used by any code.
--    Keep any value it holds by moving it into "payoutTransactionId" (only when that is empty and the
--    value is not already used), then drop the orphan column and its unique index.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'VendorPayout' AND column_name = 'externalPayoutReference') THEN
    UPDATE "VendorPayout" AS p
      SET "payoutTransactionId" = p."externalPayoutReference"
      WHERE p."payoutTransactionId" IS NULL
        AND p."externalPayoutReference" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "VendorPayout" AS o WHERE o."payoutTransactionId" = p."externalPayoutReference");
  END IF;
END $$;
DROP INDEX IF EXISTS "VendorPayout_externalPayoutReference_key";
ALTER TABLE "VendorPayout" DROP COLUMN IF EXISTS "externalPayoutReference";
