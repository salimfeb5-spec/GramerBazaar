import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

test("affiliate links redirect, count visits and persist signed clicks", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  const oldUrl = process.env.DATABASE_URL;
  const oldSecret = process.env.AUTH_SECRET;
  let disconnect: (() => Promise<void>) | undefined;
  try {
    await db.exec(`
      CREATE TABLE "User" ("id" text PRIMARY KEY, "role" text NOT NULL, "isActive" boolean NOT NULL);
      CREATE TABLE "Product" ("id" text PRIMARY KEY, "slug" text NOT NULL, "isActive" boolean NOT NULL, "isApproved" boolean NOT NULL, "status" text NOT NULL, "vendorId" text);
      CREATE TABLE "Vendor" ("id" text PRIMARY KEY, "slug" text NOT NULL, "isApproved" boolean NOT NULL, "affiliateProgramEnabled" boolean NOT NULL);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY);
      CREATE TABLE "SiteSetting" ("key" text PRIMARY KEY, "value" text NOT NULL);
      CREATE TABLE "RateLimitBucket" ("key" text PRIMARY KEY, "hits" integer NOT NULL, "resetAt" timestamp NOT NULL);
      INSERT INTO "User" VALUES ('affiliate', 'AFFILIATE', true), ('disabled', 'AFFILIATE', false);
      INSERT INTO "Product" VALUES ('product', 'test-product', true, true, 'ACTIVE', 'vendor');
      INSERT INTO "Vendor" VALUES ('vendor', 'test-store', true, true);`);
    await db.exec(await readFile("prisma/migrations/20261110220000_affiliate_links/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261110230000_affiliate_attribution/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261111000000_affiliate_click_events/migration.sql", "utf8"));
    await db.exec(`INSERT INTO "AffiliateLink" ("id","code","userId","productId") VALUES
      ('product-link','abcdefghijklmnopqrstuv','affiliate','product'),
      ('inactive-link','abcdefghijklmnopqrstuA','disabled','product');
      INSERT INTO "AffiliateLink" ("id","code","userId","vendorId") VALUES
      ('vendor-link','abcdefghijklmnopqrstuB','affiliate','vendor');`);
    await assert.rejects(db.exec(`INSERT INTO "AffiliateLink" ("id","code","userId") VALUES ('invalid','invalid','affiliate')`));
    await assert.rejects(db.exec(`INSERT INTO "AffiliateLink" ("id","code","userId","productId","vendorId") VALUES ('invalid','invalid','affiliate','product','vendor')`));
    await assert.rejects(db.exec(`INSERT INTO "AffiliateLink" ("id","code","userId","productId") VALUES ('duplicate','duplicate','affiliate','product')`));
    await server.start();
    process.env.DATABASE_URL = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1`;
    process.env.AUTH_SECRET = "test-affiliate-secret";
    const { prisma } = await import("./prisma");
    disconnect = () => prisma.$disconnect();
    const { GET } = await import("../app/r/[code]/route");
    const visit = (code: string) => GET(new Request(`https://shop.example.test/r/${code}`), { params: Promise.resolve({ code }) });
    const product = await visit("abcdefghijklmnopqrstuv");
    assert.equal(product.status, 302);
    assert.equal(product.headers.get("location"), "https://shop.example.test/products/test-product");
    const cookie = product.cookies.get("gramerbazaar-affiliate-click");
    assert.ok(cookie?.value);
    const { readAffiliateClick } = await import("./affiliate-click");
    const recordedClick = readAffiliateClick(cookie.value, "test-affiliate-secret");
    assert.equal(recordedClick?.linkId, "product-link");
    assert.ok(recordedClick?.clickId);
    const storedClick = await prisma.affiliateClickEvent.findUniqueOrThrow({ where: { id: recordedClick.clickId } });
    assert.equal(storedClick.affiliateId, recordedClick.affiliateId);
    assert.equal(storedClick.linkId, recordedClick.linkId);
    assert.equal(storedClick.clickedAt.getTime(), recordedClick.clickedAt);
    assert.equal(storedClick.expiresAt.getTime(), recordedClick.expiresAt);
    const shop = await visit("abcdefghijklmnopqrstuB");
    assert.equal(shop.headers.get("location"), "https://shop.example.test/vendors/test-store");
    const shopCookie = shop.cookies.get("gramerbazaar-affiliate-click");
    assert.ok(shopCookie?.value);
    assert.equal(readAffiliateClick(shopCookie.value, "test-affiliate-secret")?.linkId, "vendor-link");
    assert.notEqual(shopCookie.value, cookie.value);
    assert.equal(await prisma.affiliateClickEvent.count(), 2);
    await db.exec(`UPDATE "Vendor" SET "affiliateProgramEnabled" = false WHERE "id" = 'vendor'`);
    const nonparticipating = await visit("abcdefghijklmnopqrstuB");
    assert.equal(nonparticipating.status, 302);
    assert.equal(nonparticipating.cookies.get("gramerbazaar-affiliate-click"), undefined);
    assert.equal(await prisma.affiliateClickEvent.count(), 2);
    assert.equal((await visit("abcdefghijklmnopqrstuA")).status, 404);
    assert.equal((await visit("bad")).status, 404);
    await db.exec(`UPDATE "Product" SET "isActive" = false WHERE "id" = 'product'`);
    assert.equal((await visit("abcdefghijklmnopqrstuv")).status, 404);
    const counts = await prisma.affiliateLink.findMany({ select: { id: true, clicks: true }, orderBy: { id: "asc" } });
    assert.deepEqual(counts, [{ id: "inactive-link", clicks: 0 }, { id: "product-link", clicks: 1 }, { id: "vendor-link", clicks: 2 }]);
  } finally {
    await disconnect?.();
    await server.stop();
    await db.close();
    if (oldUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldUrl;
    if (oldSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = oldSecret;
  }
});
