import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("queue migration enforces deduplication, valid states and reservation timestamps", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE "User" ("id" text PRIMARY KEY); INSERT INTO "User" VALUES ('customer');`);
    await db.exec(await readFile("prisma/migrations/20261110170000_marketing_queue/migration.sql", "utf8"));
    await db.exec(`INSERT INTO "MarketingQueueItem" ("id", "userId", "campaign", "deduplicationKey", "scheduledAt") VALUES ('first', 'customer', 'ABANDONED_CART', 'cart/1', CURRENT_TIMESTAMP);`);
    await assert.rejects(db.exec(`INSERT INTO "MarketingQueueItem" ("id", "userId", "campaign", "deduplicationKey", "scheduledAt") VALUES ('duplicate', 'customer', 'ABANDONED_CART', 'cart/1', CURRENT_TIMESTAMP);`));
    await assert.rejects(db.exec(`UPDATE "MarketingQueueItem" SET "status" = 'RESERVED' WHERE "id" = 'first';`));
    await assert.rejects(db.exec(`UPDATE "MarketingQueueItem" SET "status" = 'OTHER' WHERE "id" = 'first';`));
    await db.exec(`UPDATE "MarketingQueueItem" SET "status" = 'RESERVED', "reservedAt" = CURRENT_TIMESTAMP WHERE "id" = 'first';`);
    await db.exec(`UPDATE "MarketingQueueItem" SET "status" = 'UNKNOWN', "finishedAt" = CURRENT_TIMESTAMP WHERE "id" = 'first';`);
    await assert.rejects(db.exec(`UPDATE "MarketingQueueItem" SET "status" = 'QUEUED' WHERE "id" = 'first';`));
    await db.exec(`DELETE FROM "User" WHERE "id" = 'customer';`);
    const result = await db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM "MarketingQueueItem"`);
    assert.equal(result.rows[0].count, 0);
  } finally { await db.close(); }
});
