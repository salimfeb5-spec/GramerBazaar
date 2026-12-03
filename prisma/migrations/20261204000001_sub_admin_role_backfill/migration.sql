-- 1) The account created by the first Sub-Admin version was stored as VENDOR (so it opened Seller Studio).
--    Move only that flagged account to SUB_ADMIN. Master Admin (ADMIN), vendors and customers are untouched.
UPDATE "User" SET "role" = 'SUB_ADMIN'
WHERE "isSubAdmin" = true AND "role" = 'VENDOR';

-- 2) Sub-Admins are admin accounts only: remove the vendor profile that the first version created for them.
--    Safety: a store is removed only if nothing references it (no products, orders, shipments, payouts,
--    earnings, ledger entries, ...). Its empty wallet row is removed with it. A store with any history is kept.
DO $$
DECLARE
  store record;
  ref record;
  hits bigint;
  in_use boolean;
BEGIN
  FOR store IN
    SELECT v."id" FROM "Vendor" v JOIN "User" u ON u."id" = v."userId" WHERE u."role" = 'SUB_ADMIN'
  LOOP
    in_use := false;
    FOR ref IN
      SELECT k.conrelid::regclass AS tbl, a.attname AS col
      FROM pg_constraint k
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
      WHERE k.contype = 'f' AND k.confrelid = '"Vendor"'::regclass AND k.conrelid <> '"VendorWallet"'::regclass
    LOOP
      EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1', ref.tbl, ref.col) INTO hits USING store."id";
      IF hits > 0 THEN in_use := true; END IF;
    END LOOP;
    IF in_use THEN
      RAISE NOTICE 'Sub-Admin store % kept: it has products or order history.', store."id";
    ELSE
      DELETE FROM "Vendor" WHERE "id" = store."id";
    END IF;
  END LOOP;
END $$;
