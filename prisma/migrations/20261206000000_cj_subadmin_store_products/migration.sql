-- CJ products imported by a Sub-Admin were assigned to the Official Store by mistake.
-- Move them to the importing Sub-Admin's own store. Only products that are CJ-linked, were imported by a
-- SUB_ADMIN user who owns a store, and are currently in the Official Store are changed.
-- Past order items keep their own vendorId, so existing orders are unchanged.
UPDATE "Product" p
SET "vendorId" = v."id", "updatedAt" = now()
FROM "CjProductLink" l
JOIN "User" u ON u."id" = l."importedById"
JOIN "Vendor" v ON v."userId" = u."id"
WHERE l."productId" = p."id"
  AND u."role" = 'SUB_ADMIN'
  AND p."vendorId" = (SELECT "officialVendorId" FROM "CjConnection" WHERE "id" = 'default')
  AND p."vendorId" <> v."id";
