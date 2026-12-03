import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vendorAffiliateSettingsSchema } from "./vendor-affiliate-settings";

test("affiliate settings accept a boolean and a percentage from 0 to 100 with centesimal precision", () => {
  for (const commissionPercent of [0, 0.01, 5, 15.25, 100]) {
    assert.equal(vendorAffiliateSettingsSchema.safeParse({ enabled: true, commissionPercent }).success, true);
  }
  for (const commissionPercent of [-1, 100.01, 1.001, Infinity, NaN, "5"]) {
    assert.equal(vendorAffiliateSettingsSchema.safeParse({ enabled: true, commissionPercent }).success, false);
  }
  assert.equal(vendorAffiliateSettingsSchema.safeParse({ enabled: "true", commissionPercent: 5 }).success, false);
});

test("migration defaults existing and new vendors to opt out and enforces commission bounds", async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`CREATE TABLE "Vendor" ("id" text PRIMARY KEY);
      INSERT INTO "Vendor" VALUES ('existing');`);
    await db.exec(await readFile("prisma/migrations/20261110200000_vendor_affiliate_settings/migration.sql", "utf8"));
    await db.exec(`INSERT INTO "Vendor" ("id") VALUES ('new');`);
    const result = await db.query<{ id: string; enabled: boolean; percent: string }>(
      `SELECT "id", "affiliateProgramEnabled" AS enabled, "affiliateCommissionPercent"::text AS percent FROM "Vendor" ORDER BY "id"`
    );
    assert.deepEqual(result.rows, [
      { id: "existing", enabled: false, percent: "0.00" },
      { id: "new", enabled: false, percent: "0.00" }
    ]);
    await db.exec(`UPDATE "Vendor" SET "affiliateProgramEnabled" = true, "affiliateCommissionPercent" = 15.25 WHERE "id" = 'existing'`);
    await assert.rejects(db.exec(`UPDATE "Vendor" SET "affiliateCommissionPercent" = 100.01 WHERE "id" = 'existing'`));
    await assert.rejects(db.exec(`UPDATE "Vendor" SET "affiliateCommissionPercent" = -0.01 WHERE "id" = 'existing'`));
  } finally {
    await db.close();
  }
});
