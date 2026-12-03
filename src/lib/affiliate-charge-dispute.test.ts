import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { reconcileLostAffiliateDispute } from "./affiliate-charge-dispute";

test("lost Stripe disputes reverse proportional affiliate earnings once and protect overlapping refunds", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`
      CREATE TABLE "User" ("id" text PRIMARY KEY);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "total" numeric NOT NULL, "currency" text NOT NULL, "affiliateAccountingEnabled" boolean NOT NULL);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      CREATE TABLE "StripeChargeDispute" ("id" text PRIMARY KEY, "stripeDisputeId" text UNIQUE NOT NULL, "orderId" text, "amount" numeric NOT NULL, "currency" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "ReturnCase" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      CREATE TABLE "StripeRefundRecord" ("id" text PRIMARY KEY, "caseId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "DeliveryDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      CREATE TABLE "DeliveryDisputeRefund" ("id" text PRIMARY KEY, "disputeId" text NOT NULL, "status" text NOT NULL);
      INSERT INTO "User" VALUES ('approved'), ('paid');
      INSERT INTO "Order" VALUES ('order',100,'USD',true), ('overlap',100,'USD',true), ('historical',100,'USD',false);
      INSERT INTO "OrderItem" VALUES ('i1','order'), ('i2','order'), ('i3','overlap');
      INSERT INTO "StripeChargeDispute" VALUES ('d1','dp_1','order',25,'USD','lost'), ('d2','dp_2','overlap',25,'USD','lost'), ('d3','dp_old','historical',100,'USD','lost');
      INSERT INTO "ReturnCase" VALUES ('case','overlap');
      INSERT INTO "StripeRefundRecord" VALUES ('refund','case','pending');
    `);
    await db.exec(await readFile("prisma/migrations/20261111020000_affiliate_earning_foundation/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261111060000_affiliate_payouts/migration.sql", "utf8"));
    await db.exec(`
      INSERT INTO "AffiliateWallet" ("affiliateId","approvedBalance","paidBalance","updatedAt")
        VALUES ('approved',6,0,now()), ('paid',0,5,now());
      INSERT INTO "AffiliateEarning" ("id","orderItemId","affiliateId","amount","status","updatedAt")
        VALUES ('e1','i1','approved',3,'APPROVED',now()), ('e2','i2','paid',5,'PAID',now()),
               ('e3','i3','approved',3,'APPROVED',now());
    `);
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    await assert.rejects(reconcileLostAffiliateDispute(prisma, "dp_2"), /Overlapping refunds/);
    assert.equal(await reconcileLostAffiliateDispute(prisma, "dp_old"), 0);
    assert.equal(await reconcileLostAffiliateDispute(prisma, "dp_1"), 2);
    assert.equal(await reconcileLostAffiliateDispute(prisma, "dp_1"), 2);
    const approved = await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "approved" } });
    const paid = await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "paid" } });
    assert.equal(Number(approved.approvedBalance), 5.25);
    assert.equal(Number(paid.paidBalance), 5);
    assert.equal(Number(paid.recoveryBalance), 1.25);
    assert.equal(await prisma.affiliateEarningEntry.count(), 2);
    assert.equal(Number((await prisma.affiliateEarning.findUniqueOrThrow({ where: { id: "e1" } })).reversedAmount), 0.75);
    assert.equal(Number((await prisma.affiliateEarning.findUniqueOrThrow({ where: { id: "e2" } })).reversedAmount), 1.25);
    await db.exec(`UPDATE "StripeChargeDispute" SET "amount" = 50 WHERE "id" = 'd1'`);
    await assert.rejects(reconcileLostAffiliateDispute(prisma, "dp_1"), /does not match/);
    assert.equal(await prisma.affiliateEarningEntry.count(), 2);
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
});
