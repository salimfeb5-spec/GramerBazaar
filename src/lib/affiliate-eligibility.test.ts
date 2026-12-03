import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { approveAffiliateEarning, processAffiliateApprovals } from "./affiliate-eligibility";

test("affiliate approval requires delivery hold and no unresolved cases and is atomic", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`
      CREATE TYPE "PaymentStatus" AS ENUM ('PAID','PENDING');
      CREATE TYPE "OrderStatus" AS ENUM ('PAYOUT_READY','PAID_OUT','COMPLETED');
      CREATE TYPE "ReturnCaseStatus" AS ENUM ('RETURN_RECEIVED','RETURN_REJECTED','REPLACEMENT_REJECTED','RETURN_CLOSED','REPLACEMENT_CLOSED','REFUNDED');
      CREATE TYPE "DeliveryDisputeStatus" AS ENUM ('OPEN','MANUAL_REVIEW','UNDER_REVIEW','REFUND_APPROVED','CARRIER_LOSS','RESOLVED');
      CREATE TABLE "User" ("id" text PRIMARY KEY);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "orderNumber" text NOT NULL, "status" "OrderStatus" NOT NULL, "paymentStatus" "PaymentStatus" NOT NULL, "deliveryAcceptedAt" timestamp, "returnWindowEndsAt" timestamp);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      CREATE TABLE "ReturnCase" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" "ReturnCaseStatus" NOT NULL);
      CREATE TABLE "StripeRefundRecord" ("id" text PRIMARY KEY, "caseId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "StripeChargeDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "DeliveryDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" "DeliveryDisputeStatus" NOT NULL);
      CREATE TABLE "DeliveryDisputeRefund" ("id" text PRIMARY KEY, "disputeId" text NOT NULL, "status" text NOT NULL);
      CREATE TYPE "NotificationType" AS ENUM ('ADMIN_MESSAGE');
      CREATE TABLE "Notification" ("id" text PRIMARY KEY, "userId" text NOT NULL, "orderId" text, "href" text, "title" text NOT NULL, "message" text NOT NULL, "type" "NotificationType" NOT NULL DEFAULT 'ADMIN_MESSAGE', "isRead" boolean NOT NULL DEFAULT false, "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP);
      INSERT INTO "User" VALUES ('affiliate');
      INSERT INTO "Order" VALUES ('order','ORDER','PAYOUT_READY','PAID','2026-01-01','2026-01-08');
      INSERT INTO "OrderItem" VALUES ('item','order');
    `);
    await db.exec(await readFile("prisma/migrations/20261111020000_affiliate_earning_foundation/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261111060000_affiliate_payouts/migration.sql", "utf8"));
    await db.exec(`
      INSERT INTO "AffiliateWallet" ("affiliateId","pendingBalance","updatedAt") VALUES ('affiliate',2.25,now());
      INSERT INTO "AffiliateEarning" ("id","orderItemId","affiliateId","amount","reversedAmount","status","updatedAt")
        VALUES ('earning','item','affiliate',3,0.75,'PENDING',now());
    `);
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    const approve = (date: string) => prisma!.$transaction((transaction) => approveAffiliateEarning(transaction, "earning", new Date(date)));
    assert.equal(await approve("2026-01-07T23:59:59Z"), false);
    await db.exec(`INSERT INTO "ReturnCase" VALUES ('case','order','RETURN_RECEIVED')`);
    assert.equal(await approve("2026-01-08T00:00:00Z"), false);
    await db.exec(`UPDATE "ReturnCase" SET "status" = 'REFUNDED'; INSERT INTO "StripeRefundRecord" VALUES ('refund','case','pending')`);
    assert.equal(await approve("2026-01-08T00:00:00Z"), false);
    await db.exec(`UPDATE "StripeRefundRecord" SET "status" = 'succeeded'; INSERT INTO "StripeChargeDispute" VALUES ('charge','order','needs_response')`);
    assert.equal(await approve("2026-01-08T00:00:00Z"), false);
    await db.exec(`UPDATE "StripeChargeDispute" SET "status" = 'lost'`);
    assert.equal(await approve("2026-01-08T00:00:00Z"), false);
    assert.deepEqual(await processAffiliateApprovals(prisma, new Date("2026-01-08T00:00:00Z")), { checked: 0, approved: 0 });
    await db.exec(`UPDATE "StripeChargeDispute" SET "status" = 'won'; INSERT INTO "DeliveryDispute" VALUES ('dispute','order','OPEN')`);
    assert.equal(await approve("2026-01-08T00:00:00Z"), false);
    await db.exec(`UPDATE "DeliveryDispute" SET "status" = 'RESOLVED'; INSERT INTO "DeliveryDisputeRefund" VALUES ('delivery-refund','dispute','pending')`);
    assert.equal(await approve("2026-01-08T00:00:00Z"), false);
    await db.exec(`UPDATE "DeliveryDisputeRefund" SET "status" = 'failed'`);
    await assert.rejects(prisma.$transaction(async (transaction) => {
      assert.equal(await approveAffiliateEarning(transaction, "earning", new Date("2026-01-08T00:00:00Z")), true);
      throw new Error("cancel approval");
    }), /cancel approval/);
    assert.equal(await prisma.affiliateEarningEntry.count(), 0);
    assert.equal(await approve("2026-01-08T00:00:00Z"), true);
    assert.equal(await approve("2026-01-08T00:00:00Z"), false);
    const wallet = await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "affiliate" } });
    assert.equal(Number(wallet.pendingBalance), 0);
    assert.equal(Number(wallet.approvedBalance), 2.25);
    assert.equal(await prisma.affiliateEarningEntry.count(), 1);
    assert.equal((await prisma.affiliateEarning.findUniqueOrThrow({ where: { id: "earning" } })).status, "APPROVED");
    await db.exec(`
      INSERT INTO "Order" VALUES ('blocked','BLOCKED','PAYOUT_READY','PAID','2026-01-01','2026-01-08');
      INSERT INTO "OrderItem" VALUES ('blocked-item','blocked'),('next-item','order');
      INSERT INTO "ReturnCase" VALUES ('open-case','blocked','RETURN_RECEIVED');
      INSERT INTO "AffiliateEarning" ("id","orderItemId","affiliateId","amount","status","updatedAt")
        VALUES ('blocked-earning','blocked-item','affiliate',1,'PENDING',now()), ('next-earning','next-item','affiliate',1,'PENDING',now());
      UPDATE "AffiliateWallet" SET "pendingBalance" = 2 WHERE "affiliateId" = 'affiliate';
    `);
    assert.deepEqual(await processAffiliateApprovals(prisma, new Date("2026-01-08T00:00:00Z")), { checked: 1, approved: 1 });
    assert.equal((await prisma.affiliateEarning.findUniqueOrThrow({ where: { id: "blocked-earning" } })).status, "PENDING");
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
});
