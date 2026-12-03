import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { marketingDeliveryStatisticsQuery } from "./marketing-statistics";

test("delivery event migration enforces message and webhook deduplication and cascade", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE "User" ("id" text PRIMARY KEY); INSERT INTO "User" VALUES ('customer');`);
    await db.exec(await readFile("prisma/migrations/20261110160000_marketing_delivery_events/migration.sql", "utf8"));
    await db.exec(`INSERT INTO "MarketingEmail" ("id", "userId", "campaign", "deduplicationKey", "recipientEmail", "providerEmailId") VALUES ('m1', 'customer', 'cart', 'cart/1', 'customer@example.test', 'provider1');`);
    await assert.rejects(db.exec(`INSERT INTO "MarketingEmail" ("id", "userId", "campaign", "deduplicationKey", "recipientEmail") VALUES ('m2', 'customer', 'cart', 'cart/1', 'customer@example.test');`));
    await db.exec(`INSERT INTO "MarketingEmailEvent" ("id", "marketingEmailId", "type", "occurredAt") VALUES ('event1', 'm1', 'email.delivered', CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING;`);
    await db.exec(`INSERT INTO "MarketingEmailEvent" ("id", "marketingEmailId", "type", "occurredAt") VALUES ('event1', 'm1', 'email.delivered', CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING;`);
    const count = await db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM "MarketingEmailEvent"`);
    assert.equal(count.rows[0].count, 1);
    await db.exec(`INSERT INTO "MarketingEmailEvent" ("id", "marketingEmailId", "type", "occurredAt")
      VALUES ('event2', 'm1', 'email.opened', CURRENT_TIMESTAMP), ('event3', 'm1', 'email.opened', CURRENT_TIMESTAMP);`);
    const stats = await db.query<{ campaign: string; sent: string; delivered: string; opened: string; clicked: string }>(marketingDeliveryStatisticsQuery.text);
    assert.equal(stats.rows[0].campaign, "cart");
    assert.equal(Number(stats.rows[0].sent), 1);
    assert.equal(Number(stats.rows[0].delivered), 1);
    assert.equal(Number(stats.rows[0].opened), 1);
    assert.equal(Number(stats.rows[0].clicked), 0);
    await db.exec(`DELETE FROM "User" WHERE "id" = 'customer'`);
    const afterDelete = await db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM "MarketingEmailEvent"`);
    assert.equal(afterDelete.rows[0].count, 0);
  } finally { await db.close(); }
});
