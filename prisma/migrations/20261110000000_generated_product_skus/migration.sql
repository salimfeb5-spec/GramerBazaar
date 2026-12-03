BEGIN;

CREATE TABLE "ProductSkuSequence" (
  "prefix" TEXT NOT NULL,
  "value" INTEGER NOT NULL,
  CONSTRAINT "ProductSkuSequence_pkey" PRIMARY KEY ("prefix")
);

CREATE FUNCTION allocate_product_sku(vendor_name TEXT) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
  letters TEXT;
  sku_prefix TEXT;
  sequence_number INTEGER;
  candidate TEXT;
BEGIN
  letters := upper(regexp_replace(coalesce(vendor_name, ''), '[^A-Za-z]', '', 'g'));
  sku_prefix := substr(letters || 'XX', 1, 2) || to_char(current_timestamp AT TIME ZONE 'UTC', 'MMDD');
  LOOP
    INSERT INTO "ProductSkuSequence" ("prefix", "value")
    VALUES (sku_prefix, 1)
    ON CONFLICT ("prefix") DO UPDATE
      SET "value" = "ProductSkuSequence"."value" + 1
    RETURNING "value" INTO sequence_number;

    IF sequence_number > 99999 THEN
      RAISE EXCEPTION 'SKU sequence exhausted for prefix %', sku_prefix;
    END IF;
    candidate := sku_prefix || lpad(sequence_number::TEXT, 5, '0');
    IF NOT EXISTS (SELECT 1 FROM "Product" WHERE "sku" = candidate) THEN
      RETURN candidate;
    END IF;
  END LOOP;
END;
$$;

LOCK TABLE "Product" IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE
  missing RECORD;
BEGIN
  FOR missing IN
    SELECT p."id", coalesce(v."name", 'MY') AS vendor_name
    FROM "Product" p LEFT JOIN "Vendor" v ON v."id" = p."vendorId"
    WHERE p."sku" IS NULL OR btrim(p."sku") = ''
    ORDER BY p."createdAt", p."id"
  LOOP
    UPDATE "Product" SET "sku" = allocate_product_sku(missing.vendor_name) WHERE "id" = missing."id";
  END LOOP;
END;
$$;

COMMIT;
