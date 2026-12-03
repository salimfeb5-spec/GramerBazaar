import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { cartFingerprint } from "./marketing-cart-schedule";
import { scheduleCartReminders, processCartReminder } from "./marketing-cart-processor";
import { defaultMarketingSettings, marketingSettingsKey } from "./marketing-settings";
import { MarketingDeliveryError } from "./marketing-resend";

test("cart scheduler and queue send once, enforce limits and stop after recovery or opt-out", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let client: PrismaClient | undefined;
  const oldUrl = process.env.NEXTAUTH_URL;
  const oldSecret = process.env.AUTH_SECRET;
  try {
    process.env.NEXTAUTH_URL = "https://shop.example.test";
    process.env.AUTH_SECRET = "test-secret-for-isolated-marketing-test";
    await db.exec(`CREATE TABLE "User" ("id" text PRIMARY KEY, "role" text NOT NULL, "isActive" boolean NOT NULL, "marketingEmailsEnabled" boolean NOT NULL, "email" text, "emailVerified" timestamp);
      CREATE TABLE "Order" ("id" text PRIMARY KEY);
      CREATE TABLE "SiteSetting" ("key" text PRIMARY KEY, "value" text NOT NULL, "updatedAt" timestamp NOT NULL);
      CREATE TABLE "Product" ("id" text PRIMARY KEY, "name" text NOT NULL, "price" numeric NOT NULL, "image" text NOT NULL, "isActive" boolean NOT NULL, "isApproved" boolean NOT NULL, "status" text NOT NULL, "stock" integer NOT NULL);
      CREATE TABLE "ProductVariant" ("id" text PRIMARY KEY, "stock" integer NOT NULL);
      CREATE TABLE "CartItem" ("id" text PRIMARY KEY, "userId" text NOT NULL, "productId" text NOT NULL, "productVariantId" text, "variantKey" text NOT NULL, "quantity" integer NOT NULL, "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP);
      INSERT INTO "User" VALUES ('customer', 'CUSTOMER', true, true, 'customer@example.test', CURRENT_TIMESTAMP);
      INSERT INTO "Product" VALUES ('p1', 'A & B', 12.50, '/image.png', true, true, 'ACTIVE', 5);
      INSERT INTO "CartItem" ("id","userId","productId","variantKey","quantity") VALUES ('item','customer','p1','',1);`);
    for (const migration of ["20261110160000_marketing_delivery_events", "20261110170000_marketing_queue", "20261110180000_marketing_cart_revisions", "20261110190000_marketing_cart_queue"]) {
      await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, "utf8"));
    }
    const fingerprint = cartFingerprint([{ productId: "p1", quantity: 1 }]);
    await db.query(`INSERT INTO "MarketingCartRevision" ("id","userId","fingerprint","createdAt") VALUES ('rev','customer',$1,CURRENT_TIMESTAMP - interval '23 hours')`, [fingerprint]);
    await db.exec(`INSERT INTO "MarketingCartState" ("userId","revisionId") VALUES ('customer','rev')`);
    await server.start();
    client = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    const enabled = { ...defaultMarketingSettings, enabled: true };
    await client.$executeRaw`INSERT INTO "SiteSetting" ("key","value","updatedAt") VALUES (${marketingSettingsKey}, ${JSON.stringify(enabled)}, CURRENT_TIMESTAMP)`;
    // Reminders are due 24 hours, 7 days and 14 days after the cart last changed.
    assert.equal(await scheduleCartReminders(client), 0);
    await client.$executeRaw`UPDATE "MarketingCartRevision" SET "createdAt" = CURRENT_TIMESTAMP - interval '25 hours' WHERE "id" = 'rev'`;
    assert.equal(await scheduleCartReminders(client), 1);
    await client.$executeRaw`UPDATE "MarketingCartRevision" SET "createdAt" = CURRENT_TIMESTAMP - interval '8 days' WHERE "id" = 'rev'`;
    assert.equal(await scheduleCartReminders(client), 1);
    assert.equal(await scheduleCartReminders(client), 0);
    const jobs = await client.marketingQueueItem.findMany({ orderBy: { reminderNumber: "asc" } });
    let calls = 0;
    const sender: Parameters<typeof processCartReminder>[2] = async (message) => {
      calls += 1;
      assert.equal(message.to, "customer@example.test");
      assert.match(message.html, /A &amp; B/);
      assert.match(message.html, /\/unsubscribe\?token=/);
      assert.match(message.text, /account\/marketing-preferences/);
      return "resend-id";
    };
    assert.equal(await processCartReminder(jobs[0].id, client, sender), "ACCEPTED");
    assert.equal(await processCartReminder(jobs[0].id, client, sender), "NOT_QUEUED");
    assert.equal(await processCartReminder(jobs[1].id, client, sender), "FREQUENCY_LIMIT");
    assert.equal(calls, 1);
    const sent = await client.marketingEmail.findFirstOrThrow();
    assert.equal(sent.providerEmailId, "resend-id");
    assert.ok(sent.acceptedAt);
    await client.marketingQueueItem.update({ where: { id: jobs[1].id }, data: { scheduledAt: new Date(Date.now() - 1000) } });
    await client.$executeRaw`UPDATE "MarketingCartRevision" SET "recoveredAt" = CURRENT_TIMESTAMP WHERE "id" = 'rev'`;
    await client.$executeRaw`UPDATE "MarketingQueueItem" SET "reservedAt" = CURRENT_TIMESTAMP - interval '25 hours' WHERE "id" = ${jobs[0].id}`;
    assert.equal(await processCartReminder(jobs[1].id, client, sender), "INELIGIBLE");
    assert.equal(calls, 1);
    assert.equal((await client.marketingQueueItem.findUniqueOrThrow({ where: { id: jobs[1].id } })).status, "CANCELLED");
    await client.$executeRaw`UPDATE "MarketingCartRevision" SET "recoveredAt" = NULL WHERE "id" = 'rev'`;
    await client.$executeRaw`UPDATE "User" SET "marketingEmailsEnabled" = false WHERE "id" = 'customer'`;
    await client.$executeRaw`INSERT INTO "MarketingQueueItem" ("id","userId","campaign","deduplicationKey","scheduledAt","cartRevisionId","reminderNumber")
      VALUES ('opt-out','customer','ABANDONED_CART','cart:test:optout',CURRENT_TIMESTAMP - interval '1 hour','rev',1)`;
    assert.equal(await processCartReminder("opt-out", client, sender), "INELIGIBLE");
    assert.equal(calls, 1);
    await client.$executeRaw`UPDATE "User" SET "marketingEmailsEnabled" = true WHERE "id" = 'customer'`;
    await client.$executeRaw`INSERT INTO "MarketingQueueItem" ("id","userId","campaign","deduplicationKey","scheduledAt","cartRevisionId","reminderNumber")
      VALUES ('retry','customer','ABANDONED_CART','cart:test:retry',CURRENT_TIMESTAMP - interval '1 hour','rev',1)`;
    const limited: Parameters<typeof processCartReminder>[2] = async () => { throw new MarketingDeliveryError("rate limited", "rejected", 429); };
    assert.equal(await processCartReminder("retry", client, limited), "RETRY");
    const retry = await client.marketingQueueItem.findUniqueOrThrow({ where: { id: "retry" } });
    assert.equal(retry.status, "QUEUED");
    assert.equal(retry.reservedAt, null);
    await client.marketingQueueItem.update({ where: { id: "retry" }, data: { scheduledAt: new Date(Date.now() - 1000) } });
    const uncertain: Parameters<typeof processCartReminder>[2] = async () => { throw new MarketingDeliveryError("timeout", "unknown"); };
    assert.equal(await processCartReminder("retry", client, uncertain), "UNKNOWN");
    assert.equal((await client.marketingQueueItem.findUniqueOrThrow({ where: { id: "retry" } })).status, "UNKNOWN");
    assert.equal(await processCartReminder("retry", client, sender), "NOT_QUEUED");
    assert.equal(calls, 1);
  } finally {
    await client?.$disconnect();
    await server.stop();
    await db.close();
    if (oldUrl === undefined) delete process.env.NEXTAUTH_URL; else process.env.NEXTAUTH_URL = oldUrl;
    if (oldSecret === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = oldSecret;
  }
});
