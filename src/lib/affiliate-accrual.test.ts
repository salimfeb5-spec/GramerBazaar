import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { Prisma, PrismaClient } from "@prisma/client";
import { accrueAffiliateEarning, accrueAffiliateOrder, validateAffiliateOrderAllocations } from "./affiliate-accrual";
import { approveAffiliateEarning } from "./affiliate-eligibility";
import { reverseAffiliateEarning } from "./affiliate-refund";

test("affiliate accrual records vendor-funded earnings atomically and is retry-safe", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`
      CREATE TYPE "PaymentStatus" AS ENUM ('PENDING','PAID','FAILED','REFUNDED');
      CREATE TABLE "User" ("id" text PRIMARY KEY);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "paymentStatus" "PaymentStatus" NOT NULL, "currency" text NOT NULL);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "unitPrice" numeric NOT NULL,
        "quantity" integer NOT NULL, "vendorId" text, "vendorEarnings" numeric NOT NULL, "marketplaceFee" numeric NOT NULL);
      CREATE TABLE "AffiliateAttribution" ("id" text PRIMARY KEY, "orderItemId" text UNIQUE NOT NULL, "affiliateId" text NOT NULL, "commissionPercent" numeric NOT NULL);
      CREATE TABLE "VendorPayout" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      CREATE TABLE "FinancialLedgerEntry" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      INSERT INTO "User" VALUES ('affiliate');
      INSERT INTO "Order" VALUES ('paid','PAID','USD'), ('pending','PENDING','USD'), ('euro','PAID','EUR'), ('processed','PAID','USD'), ('checkout','PENDING','USD'), ('invalid-checkout','PENDING','USD');
      INSERT INTO "OrderItem" VALUES
        ('item','paid',100,1,'vendor',95,5), ('no-attribution','paid',100,1,'vendor',95,5),
        ('not-paid','pending',100,1,'vendor',95,5), ('rollback','paid',100,1,'vendor',95,5),
        ('too-high','paid',100,1,'vendor',95,5), ('zero','paid',100,1,'vendor',95,5),
        ('wrong-currency','euro',100,1,'vendor',95,5), ('old-item','processed',100,1,'vendor',95,5),
        ('checkout-item','checkout',100,1,'vendor',95,5), ('checkout-unattributed','checkout',100,1,'vendor',95,5),
        ('invalid-item','invalid-checkout',100,1,'vendor',95,5);
      INSERT INTO "AffiliateAttribution" VALUES
        ('a1','item','affiliate',3), ('a2','not-paid','affiliate',3), ('a3','rollback','affiliate',5),
        ('a4','too-high','affiliate',96), ('a5','zero','affiliate',0), ('a6','wrong-currency','affiliate',3), ('a7','old-item','affiliate',3),
        ('a8','checkout-item','affiliate',5), ('a9','invalid-item','affiliate',96);
      INSERT INTO "VendorPayout" VALUES ('existing-payout','processed');
      ALTER TABLE "Order" ADD COLUMN "orderNumber" text, ADD COLUMN "status" text,
        ADD COLUMN "deliveryAcceptedAt" timestamp, ADD COLUMN "returnWindowEndsAt" timestamp;
      CREATE TABLE "ReturnCase" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "StripeRefundRecord" ("id" text PRIMARY KEY, "caseId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "StripeChargeDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "DeliveryDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "DeliveryDisputeRefund" ("id" text PRIMARY KEY, "disputeId" text NOT NULL, "status" text NOT NULL);
      CREATE TYPE "NotificationType" AS ENUM ('ADMIN_MESSAGE');
      CREATE TABLE "Notification" ("id" text PRIMARY KEY, "userId" text NOT NULL, "orderId" text, "href" text, "title" text NOT NULL, "message" text NOT NULL, "type" "NotificationType" NOT NULL DEFAULT 'ADMIN_MESSAGE', "isRead" boolean NOT NULL DEFAULT false, "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP);
    `);
    await db.exec(await readFile("prisma/migrations/20261111020000_affiliate_earning_foundation/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261111060000_affiliate_payouts/migration.sql", "utf8"));
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    const run = (id: string) => prisma!.$transaction((transaction) => accrueAffiliateEarning(transaction, id));
    assert.equal(await run("no-attribution"), null);
    assert.equal(await run("zero"), null);
    await assert.rejects(run("not-paid"), /paid order/);
    await assert.rejects(run("wrong-currency"), /USD/);
    await assert.rejects(run("too-high"), /exceeds vendor proceeds/);
    await assert.rejects(run("old-item"), /already started/);
    const earning = await run("item");
    assert.ok(earning);
    assert.equal(Number(earning.amount), 3);
    assert.equal((await run("item"))?.id, earning.id);
    const item = await prisma.orderItem.findUniqueOrThrow({ where: { id: "item" }, select: { vendorEarnings: true, marketplaceFee: true } });
    assert.equal(Number(item.vendorEarnings), 92);
    assert.equal(Number(item.marketplaceFee), 5);
    assert.equal(Number((await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "affiliate" } })).pendingBalance), 3);
    await prisma.$transaction((transaction) => validateAffiliateOrderAllocations(transaction, "checkout"));
    await assert.rejects(prisma.$transaction((transaction) => validateAffiliateOrderAllocations(transaction, "invalid-checkout")), /exceeds vendor proceeds/);
    await assert.rejects(prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`UPDATE "Order" SET "paymentStatus" = 'PAID' WHERE "id" = 'checkout'`;
      await accrueAffiliateOrder(transaction, "checkout");
      throw new Error("simulate payment rollback");
    }), /simulate payment rollback/);
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: "checkout" }, select: { paymentStatus: true } })).paymentStatus, "PENDING");
    await prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`UPDATE "Order" SET "paymentStatus" = 'PAID' WHERE "id" = 'checkout'`;
      assert.equal(await accrueAffiliateOrder(transaction, "checkout"), 1);
    });
    await prisma.$transaction((transaction) => accrueAffiliateOrder(transaction, "checkout"));
    assert.equal(Number((await prisma.orderItem.findUniqueOrThrow({ where: { id: "checkout-item" }, select: { vendorEarnings: true } })).vendorEarnings), 90);
    assert.equal(Number((await prisma.orderItem.findUniqueOrThrow({ where: { id: "checkout-unattributed" }, select: { vendorEarnings: true } })).vendorEarnings), 95);
    assert.equal(Number((await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "affiliate" } })).pendingBalance), 8);
    assert.equal(await prisma.affiliateEarningEntry.count(), 2);
    await assert.rejects(prisma.$transaction(async (transaction) => {
      await accrueAffiliateEarning(transaction, "rollback");
      throw new Error("cancel payment");
    }), /cancel payment/);
    assert.equal(await prisma.affiliateEarning.count(), 2);
    assert.equal(Number((await prisma.orderItem.findUniqueOrThrow({ where: { id: "rollback" }, select: { vendorEarnings: true } })).vendorEarnings), 95);
    assert.equal(Number((await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "affiliate" } })).pendingBalance), 8);

    await db.exec(`UPDATE "Order" SET "orderNumber" = 'CHECKOUT', "status" = 'PAYOUT_READY',
      "deliveryAcceptedAt" = '2026-01-01', "returnWindowEndsAt" = '2026-01-08' WHERE "id" = 'checkout'`);
    const checkoutEarning = await prisma.affiliateEarning.findUniqueOrThrow({ where: { orderItemId: "checkout-item" } });
    const approve = (date: string) => prisma!.$transaction((transaction) => approveAffiliateEarning(transaction, checkoutEarning.id, new Date(date)));
    assert.equal(await approve("2026-01-07T23:59:59Z"), false);
    assert.equal(await approve("2026-01-08T00:00:00Z"), true);
    await prisma.$transaction((transaction) => reverseAffiliateEarning(transaction, "checkout-item", "partial-refund", new Prisma.Decimal("1.25")));
    await prisma.$transaction((transaction) => reverseAffiliateEarning(transaction, "checkout-item", "partial-refund", new Prisma.Decimal("1.25")));
    const wallet = await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "affiliate" } });
    assert.equal(Number(wallet.pendingBalance), 3);
    assert.equal(Number(wallet.approvedBalance), 3.75);
    const settledEarning = await prisma.affiliateEarning.findUniqueOrThrow({ where: { id: checkoutEarning.id } });
    assert.equal(settledEarning.status, "APPROVED");
    assert.equal(Number(settledEarning.reversedAmount), 1.25);
    assert.equal(await prisma.affiliateEarningEntry.count({ where: { earningId: checkoutEarning.id } }), 3);
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
});
