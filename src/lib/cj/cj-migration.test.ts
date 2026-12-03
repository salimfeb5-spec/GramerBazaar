import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = "prisma/migrations/20261129000000_cj_dropshipping/migration.sql";

test("CJ migration: new tables only, idempotent, links cascade with products and orders", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE "Product" ("id" text PRIMARY KEY); CREATE TABLE "ProductVariant" ("id" text PRIMARY KEY); CREATE TABLE "Order" ("id" text PRIMARY KEY);
      INSERT INTO "Product" VALUES ('p1'); INSERT INTO "ProductVariant" VALUES ('v1'); INSERT INTO "Order" VALUES ('o1');`);
    const sql = await readFile(migration, "utf8");
    assert.doesNotMatch(sql, /ALTER TABLE "(Product|ProductVariant|Order|Vendor|User|OrderItem)" (ADD|DROP|ALTER) COLUMN/i, "existing tables must not change");
    await db.exec(sql);
    await db.exec(sql); // re-run safe

    // Singleton defaults: module off, markup 40, Phase-1 locks off.
    await db.exec(`INSERT INTO "CjConnection" ("updatedAt") VALUES (CURRENT_TIMESTAMP)`);
    const conn = await db.query<{ id: string; enabled: boolean; markupPercent: string; allowNonUsWarehouses: boolean; autoApproveAndPay: boolean; status: string }>(`SELECT "id","enabled","markupPercent"::text,"allowNonUsWarehouses","autoApproveAndPay","status" FROM "CjConnection"`);
    assert.deepEqual(conn.rows[0], { id: "default", enabled: false, markupPercent: "40.00", allowNonUsWarehouses: false, autoApproveAndPay: false, status: "DISCONNECTED" });
    await assert.rejects(db.exec(`UPDATE "CjConnection" SET "markupPercent" = 900`));
    await assert.rejects(db.exec(`UPDATE "CjConnection" SET "status" = 'WHATEVER'`));

    await db.exec(`INSERT INTO "CjProductLink" ("id","productId","cjPid","warehouseCountry","cjProductCost","estShippingCost","markupPercentUsed","updatedAt") VALUES ('l1','p1','CJPID1','US',20,5,40,CURRENT_TIMESTAMP)`);
    await assert.rejects(db.exec(`INSERT INTO "CjProductLink" ("id","productId","cjPid","warehouseCountry","cjProductCost","estShippingCost","markupPercentUsed","updatedAt") VALUES ('l2','p1','CJPID2','US',1,1,40,CURRENT_TIMESTAMP)`), "one link per product");
    await db.exec(`INSERT INTO "CjVariantLink" ("id","productLinkId","productVariantId","cjVid","cjCost","updatedAt") VALUES ('vl1','l1','v1','VID1',20,CURRENT_TIMESTAMP)`);
    await assert.rejects(db.exec(`INSERT INTO "CjVariantLink" ("id","productLinkId","cjVid","cjCost","updatedAt") VALUES ('vl2','l1','VID1',20,CURRENT_TIMESTAMP)`), "CJ variant id unique");

    // Deleting a variant keeps the CJ mapping (SET NULL); deleting the product removes its links.
    await db.exec(`DELETE FROM "ProductVariant" WHERE "id" = 'v1'`);
    assert.equal((await db.query<{ v: string | null }>(`SELECT "productVariantId" AS v FROM "CjVariantLink"`)).rows[0].v, null);
    await db.exec(`DELETE FROM "Product" WHERE "id" = 'p1'`);
    assert.equal((await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM "CjVariantLink"`)).rows[0].n, 0);

    // CJ orders: one per order; never "paid" without an admin approval (Phase 1 rule enforced in SQL).
    await db.exec(`INSERT INTO "CjOrder" ("id","orderId","customerAmount","updatedAt") VALUES ('c1','o1',35,CURRENT_TIMESTAMP)`);
    await assert.rejects(db.exec(`INSERT INTO "CjOrder" ("id","orderId","customerAmount","updatedAt") VALUES ('c2','o1',35,CURRENT_TIMESTAMP)`));
    await assert.rejects(db.exec(`UPDATE "CjOrder" SET "paidAt" = CURRENT_TIMESTAMP WHERE "id" = 'c1'`), "paid requires approval");
    await db.exec(`UPDATE "CjOrder" SET "approvedAt" = CURRENT_TIMESTAMP, "paidAt" = CURRENT_TIMESTAMP, "status" = 'PAID' WHERE "id" = 'c1'`);
    await assert.rejects(db.exec(`UPDATE "CjOrder" SET "status" = 'BOGUS'`));
    await db.exec(`DELETE FROM "Order" WHERE "id" = 'o1'`);
    assert.equal((await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM "CjOrder"`)).rows[0].n, 0);
  } finally { await db.close(); }
});
