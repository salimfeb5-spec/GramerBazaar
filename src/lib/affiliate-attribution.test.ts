import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { attributeAffiliateOrder } from "./affiliate-attribution";
import type { AffiliateClick } from "./affiliate-click";

test("order attribution snapshots only qualifying items and is idempotent", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`
      CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'VENDOR', 'ADMIN', 'AFFILIATE');
      CREATE TABLE "User" ("id" text PRIMARY KEY, "role" "Role" NOT NULL, "isActive" boolean NOT NULL);
      CREATE TABLE "Vendor" ("id" text PRIMARY KEY, "userId" text NOT NULL, "isApproved" boolean NOT NULL, "affiliateProgramEnabled" boolean NOT NULL, "affiliateCommissionPercent" numeric NOT NULL);
      CREATE TABLE "Product" ("id" text PRIMARY KEY);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "productId" text NOT NULL, "vendorId" text);
      INSERT INTO "User" VALUES ('affiliate','AFFILIATE',true);
      INSERT INTO "Vendor" VALUES ('v1','seller',true,true,5), ('v2','seller2',true,false,10);
      INSERT INTO "Product" VALUES ('p1'), ('p2');
      INSERT INTO "OrderItem" VALUES ('i1','order','p1','v1'), ('i2','order','p2','v2'), ('i3','other','p1','v1'), ('i4','shop-order','p1','v1'), ('i5','shop-order','p2','v2');`);
    await db.exec(await readFile("prisma/migrations/20261110220000_affiliate_links/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261110230000_affiliate_attribution/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261111000000_affiliate_click_events/migration.sql", "utf8"));
    await db.exec(`INSERT INTO "AffiliateLink" ("id","code","userId","productId") VALUES ('link','code','affiliate','p1');
      INSERT INTO "AffiliateLink" ("id","code","userId","vendorId") VALUES ('shop-link','shop-code','affiliate','v1');`);
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    const now = new Date();
    const click = { affiliateId: "affiliate", linkId: "link", clickedAt: now.getTime() - 1000, expiresAt: now.getTime() + 1000 };
    const clickId = "2b18c5a6-7690-4bdb-9065-68c5528dc234";
    await prisma.affiliateClickEvent.create({ data: {
      id: clickId, affiliateId: click.affiliateId, linkId: click.linkId,
      clickedAt: new Date(click.clickedAt), expiresAt: new Date(click.expiresAt)
    } });
    const run = (customer: string, value: AffiliateClick = click, order = "order") => prisma!.$transaction((transaction) => attributeAffiliateOrder(transaction, order, customer, value, now));
    assert.equal(await run("affiliate"), 0);
    assert.equal(await run("customer", { ...click, expiresAt: now.getTime() }), 0);
    assert.equal(await run("customer", { ...click, clickId: "2b18c5a6-7690-4bdb-9065-68c5528dc235" }), 0);
    assert.equal(await run("customer", { ...click, clickId, clickedAt: click.clickedAt - 1 }), 0);
    assert.equal(await run("customer", { ...click, clickId }), 1);
    assert.equal(await run("customer"), 0);
    const records = await prisma.affiliateAttribution.findMany();
    assert.equal(records.length, 1);
    assert.equal(records[0].orderItemId, "i1");
    assert.equal(records[0].clickId, clickId);
    assert.equal(Number(records[0].commissionPercent), 5);
    await assert.rejects(prisma.$transaction(async (transaction) => {
      assert.equal(await attributeAffiliateOrder(transaction, "shop-order", "customer", { ...click, linkId: "shop-link" }, now), 1);
      throw new Error("cancel checkout");
    }), /cancel checkout/);
    assert.equal(await prisma.affiliateAttribution.count(), 1);
    assert.equal(await run("customer", { ...click, linkId: "shop-link" }, "shop-order"), 1);
    assert.equal((await prisma.affiliateAttribution.findMany({ where: { orderItemId: "i4" } })).length, 1);
    assert.equal((await prisma.affiliateAttribution.findMany({ where: { orderItemId: "i5" } })).length, 0);
    await db.exec(`UPDATE "User" SET "isActive" = false WHERE "id" = 'affiliate'`);
    assert.equal(await run("customer", click, "other"), 0);
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
});
