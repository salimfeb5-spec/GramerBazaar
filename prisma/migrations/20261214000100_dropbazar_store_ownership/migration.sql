-- DropBazar products imported by a Sub-Admin before store selection existed were all put in the
-- GramerBazaar Official Store. Give each one back to the importing Sub-Admin's own (approved) store.
-- Only products still in the marketplace-owned Official Store are touched; Official Store imports by the
-- Master Admin and products already moved by an admin stay where they are.
UPDATE "Product" AS p
SET "vendorId" = sub_store."id"
FROM "DropbazarProductLink" AS link,
     "User" AS importer,
     "Vendor" AS sub_store,
     "Vendor" AS official
WHERE link."productId" = p."id"
  AND importer."id" = p."adminModifiedById"
  AND (importer."role" = 'SUB_ADMIN' OR importer."isSubAdmin" = true)
  AND sub_store."userId" = importer."id"
  AND sub_store."isApproved" = true
  AND official."id" = p."vendorId"
  AND official."isMarketplaceOwned" = true
  AND official."userId" IS DISTINCT FROM importer."id"
  AND official."id" = (SELECT "officialVendorId" FROM "CjConnection" WHERE "id" = 'default');
