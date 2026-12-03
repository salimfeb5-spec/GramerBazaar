import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { prepareAffiliateDeliveryRefund, settleAffiliateDeliveryRefund } from "./affiliate-delivery-refund";

test("delivery refund snapshots and reverses affiliate earnings once and blocks overlapping refunds", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`
      CREATE TABLE "User" ("id" text PRIMARY KEY);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      CREATE TABLE "ReturnCase" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      CREATE TABLE "StripeRefundRecord" ("id" text PRIMARY KEY, "caseId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "StripeChargeDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "DeliveryDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      CREATE TABLE "DeliveryDisputeRefund" ("id" text PRIMARY KEY, "disputeId" text UNIQUE NOT NULL, "status" text NOT NULL);
      INSERT INTO "User" VALUES ('pending'),('paid');
      INSERT INTO "OrderItem" VALUES ('i1','order'),('i2','order');
      INSERT INTO "DeliveryDispute" VALUES ('d1','order'),('d2','order');
      INSERT INTO "ReturnCase" VALUES ('case','order');
    `);
    await db.exec(await readFile("prisma/migrations/20261111020000_affiliate_earning_foundation/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261111060000_affiliate_payouts/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261111040000_affiliate_delivery_refunds/migration.sql", "utf8"));
    await db.exec(`
      INSERT INTO "AffiliateWallet" ("affiliateId","pendingBalance","paidBalance","updatedAt") VALUES ('pending',3,0,now()),('paid',0,5,now());
      INSERT INTO "AffiliateEarning" ("id","orderItemId","affiliateId","amount","status","updatedAt")
        VALUES ('e1','i1','pending',3,'PENDING',now()),('e2','i2','paid',5,'PAID',now());
      INSERT INTO "StripeRefundRecord" VALUES ('prior','case','succeeded');
    `);
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    const prepare = (id: string) => prisma!.$transaction((transaction) => prepareAffiliateDeliveryRefund(transaction, "order", id));
    await assert.rejects(prepare("d1"), /Existing refunds/);
    await db.exec(`DELETE FROM "StripeRefundRecord" WHERE "id" = 'prior'`);
    await db.exec(`INSERT INTO "StripeChargeDispute" VALUES ('charge','order','lost')`);
    await assert.rejects(prepare("d1"), /Stripe charge dispute/);
    await db.exec(`DELETE FROM "StripeChargeDispute" WHERE "id" = 'charge'`);
    await prisma.$transaction(async (transaction) => {
      const earnings = await prepareAffiliateDeliveryRefund(transaction, "order", "d1");
      await transaction.$executeRaw`INSERT INTO "DeliveryDisputeRefund" VALUES ('refund','d1','pending')`;
      await transaction.deliveryDisputeAffiliateAllocation.createMany({
        data: earnings.map((earning) => ({ refundId: "refund", earningId: earning.id, amount: earning.amount }))
      });
    });
    await assert.rejects(prepare("d2"), /Existing refunds/);
    await assert.rejects(prisma.$transaction(async (transaction) => {
      await settleAffiliateDeliveryRefund(transaction, "refund");
      throw new Error("cancel settlement");
    }), /cancel settlement/);
    assert.equal(await prisma.affiliateEarningEntry.count(), 0);
    await prisma.$transaction((transaction) => settleAffiliateDeliveryRefund(transaction, "refund"));
    await prisma.$transaction((transaction) => settleAffiliateDeliveryRefund(transaction, "refund"));
    const pending = await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "pending" } });
    const paid = await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "paid" } });
    assert.equal(Number(pending.pendingBalance), 0);
    assert.equal(Number(paid.paidBalance), 5);
    assert.equal(Number(paid.recoveryBalance), 5);
    assert.equal(await prisma.affiliateEarningEntry.count(), 2);
    assert.equal(await prisma.affiliateEarning.count({ where: { status: "REVERSED" } }), 2);
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
});
