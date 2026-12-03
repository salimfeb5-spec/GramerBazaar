import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { getAffiliateRevenueRows, getAffiliateRevenueSummary } from "./affiliate-revenue";
import { affiliateRevenueCsv } from "./affiliate-report";

test("revenue reports isolate affiliates, count orders once and show gross before refunds", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`
      CREATE TYPE "PaymentStatus" AS ENUM ('PENDING','PAID','FAILED','REFUNDED');
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "orderNumber" text NOT NULL, "createdAt" timestamp NOT NULL, "paymentStatus" "PaymentStatus" NOT NULL, "currency" text NOT NULL);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "productName" text NOT NULL, "unitPrice" decimal(12,2) NOT NULL, "quantity" integer NOT NULL);
      CREATE TABLE "AffiliateAttribution" ("orderItemId" text UNIQUE NOT NULL, "affiliateId" text NOT NULL);
      INSERT INTO "Order" VALUES
        ('paid','paid-order','2026-01-01','PAID','USD'),
        ('refunded','refunded-order','2026-01-02','REFUNDED','USD'),
        ('pending','pending-order','2026-01-03','PENDING','USD'),
        ('failed','failed-order','2026-01-04','FAILED','USD'),
        ('euro','euro-order','2026-01-05','PAID','EUR');
      INSERT INTO "OrderItem" VALUES
        ('i1','paid','=Formula',10.05,2), ('i2','paid','Second',5.50,1),
        ('i3','refunded','Refunded',20.00,1), ('i4','pending','Pending',100,1),
        ('i5','failed','Failed',200,1), ('i6','euro','Euro',2.30,1),
        ('i7','paid','Other affiliate',1000,1);
      INSERT INTO "AffiliateAttribution" VALUES
        ('i1','affiliate'), ('i2','affiliate'), ('i3','affiliate'), ('i4','affiliate'),
        ('i5','affiliate'), ('i6','affiliate'), ('i7','other');
    `);
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    const summary = await getAffiliateRevenueSummary(prisma, "affiliate");
    assert.deepEqual(summary, [
      { currency: "EUR", orders: 1n, items: 1n, gross: "2.30" },
      { currency: "USD", orders: 2n, items: 4n, gross: "45.60" }
    ]);
    assert.deepEqual(await getAffiliateRevenueSummary(prisma, "missing"), []);
    assert.deepEqual(await getAffiliateRevenueSummary(prisma, "' OR 1=1 --"), []);
    const rows = await getAffiliateRevenueRows(prisma, "affiliate", 100);
    assert.equal(rows.length, 4);
    assert.equal((await getAffiliateRevenueRows(prisma, "affiliate", 2)).length, 2);
    assert.ok(rows.every((row) => row.paymentStatus === "PAID" || row.paymentStatus === "REFUNDED"));
    const report = affiliateRevenueCsv(rows);
    assert.match(report, /"'=Formula"/);
    assert.match(report, /"Gross item sales before refunds"/);
    assert.doesNotMatch(report, /Other affiliate|Pending|Failed/);
    await assert.rejects(getAffiliateRevenueRows(prisma, "affiliate", 10002), /limit/);
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
});
