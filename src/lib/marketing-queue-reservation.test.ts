import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { reserveMarketingItem } from "./marketing-queue";
import { defaultMarketingSettings, marketingSettingsKey } from "./marketing-settings";

test("queue reservations check opt-in, campaign, eligibility, due time, and rolling limits", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`CREATE TABLE "User" ("id" text PRIMARY KEY, "role" text NOT NULL, "isActive" boolean NOT NULL,
      "marketingEmailsEnabled" boolean NOT NULL, "email" text, "emailVerified" timestamp);
      CREATE TABLE "SiteSetting" ("key" text PRIMARY KEY, "value" text NOT NULL, "updatedAt" timestamp NOT NULL);
      INSERT INTO "User" VALUES ('customer', 'CUSTOMER', true, true, 'customer@example.test', CURRENT_TIMESTAMP);`);
    await db.exec(await readFile("prisma/migrations/20261110170000_marketing_queue/migration.sql", "utf8"));
    await db.exec(`ALTER TABLE "MarketingQueueItem" ADD COLUMN "cartRevisionId" text, ADD COLUMN "reminderNumber" integer;`);
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    const client = prisma;
    await client.$executeRaw`INSERT INTO "SiteSetting" ("key", "value", "updatedAt") VALUES (${marketingSettingsKey}, ${JSON.stringify(defaultMarketingSettings)}, CURRENT_TIMESTAMP)`;
    await client.$executeRaw`INSERT INTO "MarketingQueueItem" ("id", "userId", "campaign", "deduplicationKey", "scheduledAt") VALUES
      ('one', 'customer', 'ABANDONED_CART', 'one', CURRENT_TIMESTAMP - interval '1 hour'),
      ('two', 'customer', 'ABANDONED_CART', 'two', CURRENT_TIMESTAMP - interval '1 hour'),
      ('future', 'customer', 'ABANDONED_CART', 'future', CURRENT_TIMESTAMP + interval '1 hour')`;
    const eligible = async () => true;
    assert.equal((await reserveMarketingItem("missing", eligible, client)).status, "NOT_FOUND");
    assert.equal((await reserveMarketingItem("future", eligible, client)).status, "NOT_DUE");
    assert.equal((await reserveMarketingItem("one", eligible, client)).status, "DISABLED");
    const enabled = { ...defaultMarketingSettings, enabled: true };
    await client.$executeRaw`UPDATE "SiteSetting" SET "value" = ${JSON.stringify(enabled)} WHERE "key" = ${marketingSettingsKey}`;
    await client.$executeRaw`UPDATE "User" SET "marketingEmailsEnabled" = false WHERE "id" = 'customer'`;
    assert.equal((await reserveMarketingItem("one", eligible, client)).status, "INELIGIBLE");
    await client.$executeRaw`UPDATE "User" SET "marketingEmailsEnabled" = true, "emailVerified" = NULL WHERE "id" = 'customer'`;
    assert.equal((await reserveMarketingItem("one", eligible, client)).status, "INELIGIBLE");
    await client.$executeRaw`UPDATE "User" SET "emailVerified" = CURRENT_TIMESTAMP WHERE "id" = 'customer'`;
    const disabledCampaign = { ...enabled, abandonedCart: { ...enabled.abandonedCart, enabled: false } };
    await client.$executeRaw`UPDATE "SiteSetting" SET "value" = ${JSON.stringify(disabledCampaign)} WHERE "key" = ${marketingSettingsKey}`;
    assert.equal((await reserveMarketingItem("one", eligible, client)).status, "DISABLED");
    await client.$executeRaw`UPDATE "SiteSetting" SET "value" = ${JSON.stringify(enabled)} WHERE "key" = ${marketingSettingsKey}`;
    assert.equal((await reserveMarketingItem("one", async () => false, client)).status, "INELIGIBLE");
    assert.equal((await reserveMarketingItem("one", eligible, client)).status, "RESERVED");
    assert.equal((await reserveMarketingItem("one", eligible, client)).status, "NOT_QUEUED");
    assert.equal((await reserveMarketingItem("two", eligible, client)).status, "FREQUENCY_LIMIT");
    await client.$executeRaw`UPDATE "MarketingQueueItem" SET "status" = 'UNKNOWN', "finishedAt" = CURRENT_TIMESTAMP WHERE "id" = 'one'`;
    assert.equal((await reserveMarketingItem("two", eligible, client)).status, "FREQUENCY_LIMIT");
    await client.$executeRaw`UPDATE "MarketingQueueItem" SET "reservedAt" = CURRENT_TIMESTAMP - interval '2 days' WHERE "id" = 'one'`;
    for (let index = 0; index < 4; index += 1) {
      const id = `past-${index}`;
      await client.$executeRaw`INSERT INTO "MarketingQueueItem" ("id", "userId", "campaign", "deduplicationKey", "scheduledAt", "status", "reservedAt", "finishedAt")
        VALUES (${id}, 'customer', 'ABANDONED_CART', ${id}, CURRENT_TIMESTAMP - interval '3 days', 'ACCEPTED', CURRENT_TIMESTAMP - interval '2 days', CURRENT_TIMESTAMP - interval '2 days')`;
    }
    assert.equal((await reserveMarketingItem("two", eligible, client)).status, "FREQUENCY_LIMIT");
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
});
