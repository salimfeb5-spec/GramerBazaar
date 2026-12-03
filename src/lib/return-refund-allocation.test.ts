import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import Stripe from "stripe";

test("return requests reserve proportional shares and reuse in-flight refunds", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  const oldUrl = process.env.DATABASE_URL;
  let disconnect: (() => Promise<void>) | undefined;
  try {
    await db.exec(`
      CREATE TYPE "ReturnCaseStatus" AS ENUM ('RETURN_RECEIVED', 'REFUND_PENDING');
      CREATE TABLE "User" ("id" text PRIMARY KEY);
      CREATE TABLE "SiteSetting" ("key" text PRIMARY KEY, "value" text NOT NULL, "updatedAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "orderNumber" text NOT NULL, "paymentStatus" text NOT NULL, "stripePaymentIntentId" text, "currency" text NOT NULL);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "quantity" integer NOT NULL, "unitPrice" numeric NOT NULL, "marketplaceFee" numeric NOT NULL, "vendorEarnings" numeric NOT NULL);
      CREATE TABLE "ReturnCase" (
        "id" text PRIMARY KEY, "orderId" text NOT NULL, "orderItemId" text NOT NULL, "customerId" text NOT NULL,
        "vendorId" text, "requestType" text NOT NULL, "reason" text NOT NULL, "status" "ReturnCaseStatus" NOT NULL,
        "quantity" integer NOT NULL, "comments" text, "shippingResponsibility" text NOT NULL,
        "returnTrackingNumber" text, "replacementTrackingNumber" text, "refundAmount" numeric NOT NULL DEFAULT 0,
        "vendorRefundAmount" numeric NOT NULL DEFAULT 0, "commissionReversed" numeric NOT NULL DEFAULT 0,
        "replacementCost" numeric NOT NULL DEFAULT 0, "resolutionNote" text, "refundRequestedAt" timestamp,
        "closedAt" timestamp, "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE "StripeRefundRecord" (
        "id" text PRIMARY KEY, "caseId" text NOT NULL, "stripeRefundId" text UNIQUE, "stripePaymentIntentId" text NOT NULL,
        "amount" numeric NOT NULL, "vendorReversalAmount" numeric NOT NULL DEFAULT 0, "commissionReversed" numeric NOT NULL DEFAULT 0,
        "status" text NOT NULL, "transferReversalStatus" text NOT NULL DEFAULT 'NOT_REQUIRED',
        "transferReversalAttempts" integer NOT NULL DEFAULT 0, "stripeTransferReversalId" text UNIQUE,
        "idempotencyKey" text UNIQUE NOT NULL, "failureReason" text, "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE "ReturnCaseAudit" ("id" text PRIMARY KEY, "caseId" text NOT NULL, "actorId" text, "action" text NOT NULL, "details" jsonb, "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE "DeliveryDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      CREATE TABLE "StripeChargeDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "DeliveryDisputeRefund" ("id" text PRIMARY KEY, "disputeId" text NOT NULL, "status" text NOT NULL);
      INSERT INTO "Order" VALUES ('o', 'ORDER', 'PAID', 'pi_test', 'USD');
      INSERT INTO "OrderItem" VALUES ('i', 1, 100, 10, 90);
      INSERT INTO "OrderItem" VALUES ('affiliate-item', 1, 100, 5, 92);
      INSERT INTO "User" VALUES ('affiliate');
      INSERT INTO "ReturnCase" ("id","orderId","orderItemId","customerId","vendorId","requestType","reason","status","quantity","shippingResponsibility")
        VALUES ('c','o','i','buyer','vendor','RETURN','DAMAGED_ITEM','RETURN_RECEIVED',1,'VENDOR'),
        ('affiliate-case','o','affiliate-item','buyer','vendor','RETURN','DAMAGED_ITEM','RETURN_RECEIVED',1,'VENDOR');
    `);
    await db.exec(await readFile("prisma/migrations/20261111020000_affiliate_earning_foundation/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261111060000_affiliate_payouts/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261111030000_affiliate_refund_allocation/migration.sql", "utf8"));
    await db.exec(`INSERT INTO "AffiliateEarning" ("id","orderItemId","affiliateId","amount","status","updatedAt")
      VALUES ('earning','affiliate-item','affiliate',3,'PENDING',now())`);
    await server.start();
    process.env.DATABASE_URL = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1`;
    const { prisma } = await import("./prisma");
    disconnect = () => prisma.$disconnect();
    const { requestStripeRefund } = await import("./return-workflow");
    const stripe = new Stripe("sk_test_example");
    const calls: string[] = [];
    stripe.refunds.create = async (_params, options) => {
      calls.push(options?.idempotencyKey ?? "");
      return {
        ...({ id: `re_${calls.length}`, status: "pending" } as Stripe.Refund),
        lastResponse: { headers: {}, requestId: "req_test", statusCode: 200 }
      };
    };

    await requestStripeRefund("c", 25, "admin", stripe);
    await requestStripeRefund("c", 25, "admin", stripe);
    assert.equal(calls.length, 1);
    await assert.rejects(requestStripeRefund("c", 30, "admin", stripe), /different amount/);
    const first = await prisma.stripeRefundRecord.findFirstOrThrow();
    assert.equal(Number(first.vendorReversalAmount), 22.5);
    assert.equal(Number(first.commissionReversed), 2.5);
    await prisma.stripeRefundRecord.update({ where: { id: first.id }, data: { status: "succeeded" } });
    await prisma.returnCase.update({ where: { id: "c" }, data: { status: "RETURN_RECEIVED" } });
    await requestStripeRefund("c", 75, "admin", stripe);
    const records = await prisma.stripeRefundRecord.findMany();
    assert.equal(records.length, 2);
    assert.equal(records.reduce((sum, record) => sum + Number(record.vendorReversalAmount), 0), 90);
    assert.equal(records.reduce((sum, record) => sum + Number(record.commissionReversed), 0), 10);
    await db.exec(`INSERT INTO "StripeChargeDispute" VALUES ('charge','o','lost')`);
    await assert.rejects(requestStripeRefund("affiliate-case", 25, "admin", stripe), /Stripe charge dispute/);
    await db.exec(`DELETE FROM "StripeChargeDispute" WHERE "id" = 'charge'`);
    await requestStripeRefund("affiliate-case", 25, "admin", stripe);
    const affiliateRefund = await prisma.stripeRefundRecord.findFirstOrThrow({ where: { caseId: "affiliate-case" } });
    assert.equal(Number(affiliateRefund.vendorReversalAmount), 23);
    assert.equal(Number(affiliateRefund.commissionReversed), 1.25);
    assert.equal(Number(affiliateRefund.affiliateReversalAmount), 0.75);
    await prisma.stripeRefundRecord.update({ where: { id: affiliateRefund.id }, data: { status: "succeeded" } });
    await prisma.returnCase.update({ where: { id: "affiliate-case" }, data: { status: "RETURN_RECEIVED" } });
    await requestStripeRefund("affiliate-case", 75, "admin", stripe);
    const affiliateRecords = await prisma.stripeRefundRecord.findMany({ where: { caseId: "affiliate-case" } });
    assert.equal(affiliateRecords.reduce((sum, record) => sum + Number(record.vendorReversalAmount), 0), 92);
    assert.equal(affiliateRecords.reduce((sum, record) => sum + Number(record.commissionReversed), 0), 5);
    assert.equal(affiliateRecords.reduce((sum, record) => sum + Number(record.affiliateReversalAmount), 0), 3);
    await db.exec(`INSERT INTO "DeliveryDispute" VALUES ('dispute','o'); INSERT INTO "DeliveryDisputeRefund" VALUES ('delivery-refund','dispute','pending')`);
    await prisma.returnCase.update({ where: { id: "affiliate-case" }, data: { status: "RETURN_RECEIVED" } });
    await assert.rejects(requestStripeRefund("affiliate-case", 1, "admin", stripe), /delivery-dispute refund/);
  } finally {
    await disconnect?.();
    await server.stop();
    await db.close();
    if (oldUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldUrl;
  }
});
