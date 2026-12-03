import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("SKU migration preserves existing codes, backfills missing values and skips collisions", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE "Vendor" ("id" text PRIMARY KEY, "name" text NOT NULL);
      CREATE TABLE "Product" (
        "id" text PRIMARY KEY, "vendorId" text, "sku" text UNIQUE, "createdAt" timestamptz NOT NULL DEFAULT now()
      );
      INSERT INTO "Vendor" VALUES ('vendor', 'Salim');
      INSERT INTO "Product" ("id", "vendorId", "sku") VALUES
        ('existing', 'vendor', 'SA' || to_char(current_timestamp AT TIME ZONE 'UTC', 'MMDD') || '00001'),
        ('missing', 'vendor', NULL), ('no-vendor', NULL, NULL);
    `);
    const migration = await readFile("prisma/migrations/20261110000000_generated_product_skus/migration.sql", "utf8");
    await db.exec(migration);
    const rows = await db.query<{ id: string; sku: string }>('SELECT "id", "sku" FROM "Product" ORDER BY "id"');
    assert.match(rows.rows[0].sku, /^SA\d{4}00001$/);
    assert.match(rows.rows[1].sku, /^SA\d{4}00002$/);
    assert.match(rows.rows[2].sku, /^MY\d{4}00001$/);

    const next = await db.query<{ sku: string }>("SELECT allocate_product_sku('Salim') AS sku");
    assert.match(next.rows[0].sku, /^SA\d{4}00003$/);
    const shortName = await db.query<{ sku: string }>("SELECT allocate_product_sku('1!') AS sku");
    assert.match(shortName.rows[0].sku, /^XX\d{4}00001$/);

    await db.exec(`UPDATE "ProductSkuSequence" SET "value" = 99999 WHERE "prefix" LIKE 'SA%'`);
    await assert.rejects(db.query("SELECT allocate_product_sku('Salim')"), /SKU sequence exhausted/);
  } finally {
    await db.close();
  }
});
