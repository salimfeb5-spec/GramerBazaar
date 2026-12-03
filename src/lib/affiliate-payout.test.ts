import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { Prisma, PrismaClient } from "@prisma/client";
import { approveAffiliateEarning, processAffiliateApprovals } from "./affiliate-eligibility";
import {
  claimAffiliatePayout,
  executeAffiliatePayout,
  handleAffiliateTransferEvent,
  processAffiliatePayouts,
  reconcileAffiliatePayouts,
  releaseAffiliatePayoutHold,
  resolveAffiliatePayout,
  retryAffiliatePayout,
  type AffiliateStripeClient,
  type AffiliateTransfer
} from "./affiliate-payout";
import { reverseAffiliateEarning } from "./affiliate-refund";

const HOLD_DONE = new Date("2026-01-08T00:00:00Z");

async function withDb(run: (context: { db: PGlite; prisma: PrismaClient }) => Promise<void>) {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`
      CREATE TYPE "Role" AS ENUM ('CUSTOMER','AFFILIATE');
      CREATE TYPE "PaymentStatus" AS ENUM ('PAID','PENDING');
      CREATE TYPE "OrderStatus" AS ENUM ('PAYOUT_READY','PAID_OUT','COMPLETED');
      CREATE TYPE "ReturnCaseStatus" AS ENUM ('RETURN_RECEIVED','RETURN_REJECTED','REPLACEMENT_REJECTED','RETURN_CLOSED','REPLACEMENT_CLOSED','REFUNDED');
      CREATE TYPE "DeliveryDisputeStatus" AS ENUM ('OPEN','MANUAL_REVIEW','UNDER_REVIEW','REFUND_APPROVED','CARRIER_LOSS','RESOLVED');
      CREATE TABLE "User" ("id" text PRIMARY KEY, "role" "Role" NOT NULL DEFAULT 'AFFILIATE', "isActive" boolean NOT NULL DEFAULT true, "emailVerified" timestamp DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "orderNumber" text NOT NULL, "status" "OrderStatus" NOT NULL, "paymentStatus" "PaymentStatus" NOT NULL, "deliveryAcceptedAt" timestamp, "returnWindowEndsAt" timestamp);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL);
      CREATE TABLE "ReturnCase" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" "ReturnCaseStatus" NOT NULL);
      CREATE TABLE "StripeRefundRecord" ("id" text PRIMARY KEY, "caseId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "StripeChargeDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" text NOT NULL);
      CREATE TABLE "DeliveryDispute" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "status" "DeliveryDisputeStatus" NOT NULL);
      CREATE TABLE "DeliveryDisputeRefund" ("id" text PRIMARY KEY, "disputeId" text NOT NULL, "status" text NOT NULL);
      CREATE TYPE "NotificationType" AS ENUM ('ADMIN_MESSAGE');
      CREATE TABLE "Notification" ("id" text PRIMARY KEY, "userId" text NOT NULL, "orderId" text, "href" text, "title" text NOT NULL, "message" text NOT NULL, "type" "NotificationType" NOT NULL DEFAULT 'ADMIN_MESSAGE', "isRead" boolean NOT NULL DEFAULT false, "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP);
      INSERT INTO "User" ("id") VALUES ('affiliate');
    `);
    for (const migration of ["20261111010000_affiliate_payout_account", "20261111020000_affiliate_earning_foundation", "20261111060000_affiliate_payouts"]) {
      await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, "utf8"));
    }
    await db.exec(`INSERT INTO "AffiliatePayoutAccount" ("userId","stripeAccountId","detailsSubmitted","payoutsEnabled","transfersEnabled","syncedAt") VALUES ('affiliate','acct_aff',true,true,true,now())`);
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    await run({ db, prisma });
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
}

// Seeds delivered orders with PENDING earnings, ACCRUAL ledger entries and the pending wallet balance.
async function seed(db: PGlite, id: string, amount: number) {
  await db.exec(`
    INSERT INTO "Order" VALUES ('order-${id}','ORDER-${id}','PAYOUT_READY','PAID','2026-01-01','2026-01-08');
    INSERT INTO "OrderItem" VALUES ('item-${id}','order-${id}');
    INSERT INTO "AffiliateWallet" ("affiliateId","pendingBalance","updatedAt") VALUES ('affiliate',${amount},now())
      ON CONFLICT ("affiliateId") DO UPDATE SET "pendingBalance" = "AffiliateWallet"."pendingBalance" + ${amount};
    INSERT INTO "AffiliateEarning" ("id","orderItemId","affiliateId","amount","status","updatedAt") VALUES ('earning-${id}','item-${id}','affiliate',${amount},'PENDING',now());
    INSERT INTO "AffiliateEarningEntry" ("id","earningId","type","amount","idempotencyKey") VALUES ('entry-${id}','earning-${id}','ACCRUAL',${amount},'accrual-${id}');
  `);
}

type Mode = "ok" | "timeout-after-create" | "timeout-before-create" | "invalid";

function fakeStripe() {
  const transfers: Array<AffiliateTransfer & { transfer_group: string }> = [];
  const byKey = new Map<string, AffiliateTransfer>();
  const state = { mode: "ok" as Mode, creates: 0, accountEnabled: true };
  const connection = () => Object.assign(new Error("connection reset"), { type: "StripeConnectionError" });
  const client: AffiliateStripeClient = {
    transfers: {
      async list(params) {
        return { data: transfers.filter((transfer) => transfer.transfer_group === params.transfer_group) };
      },
      async create(params, options) {
        const cached = byKey.get(options.idempotencyKey);
        if (cached) return cached;
        if (state.mode === "invalid") throw Object.assign(new Error("balance_insufficient"), { type: "StripeInvalidRequestError" });
        if (state.mode === "timeout-before-create") {
          state.mode = "ok";
          throw connection();
        }
        state.creates++;
        const transfer = { id: `tr_${transfers.length + 1}`, amount: params.amount, currency: params.currency, destination: params.destination, metadata: params.metadata, reversed: false, amount_reversed: 0, transfer_group: params.transfer_group };
        transfers.push(transfer);
        byKey.set(options.idempotencyKey, transfer);
        if (state.mode === "timeout-after-create") {
          state.mode = "ok";
          throw connection();
        }
        return transfer;
      },
      async retrieve(id) {
        const found = transfers.find((transfer) => transfer.id === id);
        if (!found) throw new Error("missing transfer");
        return found;
      }
    },
    accounts: {
      async retrieve() {
        return { details_submitted: state.accountEnabled, payouts_enabled: state.accountEnabled, capabilities: { transfers: state.accountEnabled ? "active" : "inactive" } };
      }
    }
  };
  return { client, transfers, state };
}

const wallet = async (prisma: PrismaClient) => {
  const row = await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "affiliate" } });
  return {
    pending: Number(row.pendingBalance),
    approved: Number(row.approvedBalance),
    processing: Number(row.processingBalance),
    paid: Number(row.paidBalance),
    recovery: Number(row.recoveryBalance),
    hold: row.payoutHold
  };
};
const statuses = async (prisma: PrismaClient) =>
  Object.fromEntries((await prisma.affiliateEarning.findMany({ orderBy: { id: "asc" } })).map((earning) => [earning.id, earning.status]));
const approveAll = async (prisma: PrismaClient) => processAffiliateApprovals(prisma, HOLD_DONE);

test("affiliate earning flows from pending through hold, approval, Stripe transfer and paid", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 3);
    await seed(db, "b", 2);
    const early = new Date("2026-01-07T00:00:00Z");
    assert.deepEqual(await approveAll(prisma).then(() => processAffiliatePayouts(prisma, stripe.client, early)), { retried: 0, claimed: 0, paid: 0, failed: 0, errors: 0 });
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 5, processing: 0, paid: 0, recovery: 0, hold: false });

    const summary = await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    assert.deepEqual(summary, { retried: 0, claimed: 1, paid: 1, failed: 0, errors: 0 });
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 0, processing: 0, paid: 5, recovery: 0, hold: false });
    assert.equal(stripe.transfers.length, 1);
    assert.equal(stripe.transfers[0].amount, 500);
    assert.equal(stripe.transfers[0].destination, "acct_aff");
    const payout = await prisma.affiliatePayout.findFirstOrThrow({ include: { items: true } });
    assert.equal(payout.status, "PAID");
    assert.equal(payout.stripeTransferId, "tr_1");
    assert.ok(payout.paidAt);
    assert.equal(payout.items.length, 2);
    assert.deepEqual(await statuses(prisma), { "earning-a": "PAID", "earning-b": "PAID" });
    assert.equal(await prisma.affiliateEarningEntry.count({ where: { type: "PAYOUT" } }), 2);

    await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    assert.equal(stripe.transfers.length, 1);
    assert.equal(await prisma.affiliatePayout.count(), 1);
    assert.equal((await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).ok, true);
    assert.equal(await prisma.notification.count({ where: { title: "Affiliate payout sent" } }), 1);
  });
});

test("payouts are not claimed below the minimum or without an enabled Stripe account", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 0.5);
    await approveAll(prisma);
    assert.equal(await claimAffiliatePayout(prisma, "affiliate", HOLD_DONE), null);
    await seed(db, "b", 1);
    await approveAll(prisma);
    await db.exec(`UPDATE "AffiliatePayoutAccount" SET "transfersEnabled" = false`);
    assert.equal(await claimAffiliatePayout(prisma, "affiliate", HOLD_DONE), null);
    await db.exec(`UPDATE "AffiliatePayoutAccount" SET "transfersEnabled" = true`);
    const [first, second] = await Promise.all([claimAffiliatePayout(prisma, "affiliate", HOLD_DONE), claimAffiliatePayout(prisma, "affiliate", HOLD_DONE)]);
    assert.equal([first, second].filter(Boolean).length, 1);
    assert.equal((await executeAffiliatePayout(prisma, stripe.client, (first ?? second)!, HOLD_DONE)).status, "paid");
    assert.equal(stripe.transfers[0].amount, 150);
  });
});

test("a payout order that becomes ineligible before the first attempt is released without a transfer", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 4);
    await approveAll(prisma);
    const id = (await claimAffiliatePayout(prisma, "affiliate", HOLD_DONE))!;
    await db.exec(`INSERT INTO "StripeChargeDispute" VALUES ('dispute','order-a','needs_response')`);
    assert.equal((await executeAffiliatePayout(prisma, stripe.client, id, HOLD_DONE)).status, "failed");
    assert.equal(stripe.transfers.length, 0);
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 4, processing: 0, paid: 0, recovery: 0, hold: false });
    assert.deepEqual(await statuses(prisma), { "earning-a": "APPROVED" });
    assert.equal((await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).ok, true);
  });
});

test("Stripe timeouts retry safely without duplicate transfers", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 5);
    await approveAll(prisma);

    stripe.state.mode = "timeout-before-create";
    let summary = await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    assert.equal(summary.claimed, 1);
    let payout = await prisma.affiliatePayout.findFirstOrThrow();
    assert.equal(payout.status, "PROCESSING");
    assert.equal(payout.outcomeUnknown, true);
    assert.equal(stripe.transfers.length, 0);
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 0, processing: 5, paid: 0, recovery: 0, hold: false });
    await db.exec(`UPDATE "AffiliatePayout" SET "leaseUntil" = '2026-01-09'`);
    assert.equal((await executeAffiliatePayout(prisma, stripe.client, payout.id, HOLD_DONE)).status, "skipped");
    await db.exec(`UPDATE "AffiliatePayout" SET "leaseUntil" = NULL`);

    stripe.state.mode = "timeout-after-create";
    assert.equal((await retryAffiliatePayout(prisma, stripe.client, payout.id, HOLD_DONE)).status, "unknown");
    assert.equal(stripe.transfers.length, 1);
    assert.equal((await retryAffiliatePayout(prisma, stripe.client, payout.id, HOLD_DONE)).status, "paid");
    assert.equal(stripe.transfers.length, 1);
    assert.equal(stripe.state.creates, 1);
    payout = await prisma.affiliatePayout.findFirstOrThrow();
    assert.equal(payout.status, "PAID");
    assert.equal(payout.attemptCount, 3);
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 0, processing: 0, paid: 5, recovery: 0, hold: false });
    assert.equal((await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).ok, true);
  });
});

test("an unknown outcome with no transfer after the idempotency window releases the earnings", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 5);
    await approveAll(prisma);
    stripe.state.mode = "timeout-before-create";
    await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    const payout = await prisma.affiliatePayout.findFirstOrThrow();
    const later = new Date(HOLD_DONE.getTime() + 24 * 3600 * 1000);
    assert.equal((await retryAffiliatePayout(prisma, stripe.client, payout.id, later)).status, "failed");
    assert.equal((await prisma.affiliatePayout.findUniqueOrThrow({ where: { id: payout.id } })).status, "FAILED");
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 5, processing: 0, paid: 0, recovery: 0, hold: false });
    assert.equal((await processAffiliatePayouts(prisma, stripe.client, later)).claimed, 0);
    assert.equal((await processAffiliatePayouts(prisma, stripe.client, new Date(later.getTime() + 7 * 3600 * 1000))).paid, 1);
    assert.equal(stripe.transfers.length, 1);
  });
});

test("definite Stripe failures and disabled accounts restore approved earnings and can be paid later", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 5);
    await approveAll(prisma);
    stripe.state.mode = "invalid";
    assert.deepEqual(await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE), { retried: 0, claimed: 1, paid: 0, failed: 1, errors: 0 });
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 5, processing: 0, paid: 0, recovery: 0, hold: false });
    assert.deepEqual(await statuses(prisma), { "earning-a": "APPROVED" });
    assert.equal((await prisma.affiliatePayout.findFirstOrThrow()).status, "FAILED");

    assert.equal((await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).claimed, 0);
    const t1 = new Date(HOLD_DONE.getTime() + 7 * 3600 * 1000);
    const t2 = new Date(t1.getTime() + 7 * 3600 * 1000);
    stripe.state.accountEnabled = false;
    assert.equal((await processAffiliatePayouts(prisma, stripe.client, t1)).failed, 1);
    stripe.state.accountEnabled = true;
    stripe.state.mode = "ok";
    assert.equal((await processAffiliatePayouts(prisma, stripe.client, t2)).paid, 1);
    assert.equal(await prisma.affiliatePayout.count({ where: { status: "FAILED" } }), 2);
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 0, processing: 0, paid: 5, recovery: 0, hold: false });
    assert.equal((await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).ok, true);
  });
});

test("duplicate Stripe transfers put the affiliate on hold until an admin resolves them", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 5);
    await approveAll(prisma);
    stripe.state.mode = "timeout-after-create";
    await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    const payout = await prisma.affiliatePayout.findFirstOrThrow();
    stripe.transfers.push({ ...stripe.transfers[0], id: "tr_duplicate" });
    assert.equal((await retryAffiliatePayout(prisma, stripe.client, payout.id, HOLD_DONE)).status, "review");
    assert.equal((await wallet(prisma)).hold, true);
    assert.equal((await retryAffiliatePayout(prisma, stripe.client, payout.id, HOLD_DONE)).status, "review");
    await assert.rejects(resolveAffiliatePayout(prisma, stripe.client, payout.id, HOLD_DONE), /Multiple Stripe transfers/);
    await assert.rejects(releaseAffiliatePayoutHold(prisma, "affiliate"), /unknown outcomes/);
    const report = await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    assert.deepEqual(report.issues.map((issue) => issue.kind).sort(), ["OUTCOME_UNKNOWN", "PAYOUT_HOLD"]);
    stripe.transfers.pop();
    assert.equal((await resolveAffiliatePayout(prisma, stripe.client, payout.id, HOLD_DONE)).status, "paid");
    await releaseAffiliatePayoutHold(prisma, "affiliate");
    assert.equal((await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).ok, true);
  });
});

test("refunds after payout create recovery debt that offsets the next payout, including fully offset payouts", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 5);
    await approveAll(prisma);
    await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    await prisma.$transaction((transaction) => reverseAffiliateEarning(transaction, "item-a", "refund-a", new Prisma.Decimal(2)));
    assert.equal((await wallet(prisma)).recovery, 2);
    assert.deepEqual(await statuses(prisma), { "earning-a": "PAID" });

    await seed(db, "b", 4);
    await approveAll(prisma);
    await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    const second = await prisma.affiliatePayout.findFirstOrThrow({ where: { grossAmount: 4 } });
    assert.equal(Number(second.recoveryApplied), 2);
    assert.equal(Number(second.amount), 2);
    assert.equal(stripe.transfers[1].amount, 200);
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 0, processing: 0, paid: 9, recovery: 0, hold: false });

    await prisma.$transaction((transaction) => reverseAffiliateEarning(transaction, "item-b", "refund-b", new Prisma.Decimal(3)));
    await seed(db, "c", 1.5);
    await approveAll(prisma);
    assert.equal((await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).paid, 1);
    assert.equal(stripe.transfers.length, 2);
    const offsetOnly = await prisma.affiliatePayout.findFirstOrThrow({ where: { grossAmount: 1.5 } });
    assert.equal(offsetOnly.status, "PAID");
    assert.equal(offsetOnly.stripeTransferId, null);
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 0, processing: 0, paid: 10.5, recovery: 1.5, hold: false });
    assert.equal((await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).ok, true);
  });
});

test("a refund while a payout is processing is carried as recovery and undone if the payout fails", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 5);
    await approveAll(prisma);
    const id = (await claimAffiliatePayout(prisma, "affiliate", HOLD_DONE))!;
    await prisma.$transaction((transaction) => reverseAffiliateEarning(transaction, "item-a", "refund-a", new Prisma.Decimal(1)));
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 0, processing: 5, paid: 0, recovery: 1, hold: false });
    stripe.state.mode = "invalid";
    assert.equal((await executeAffiliatePayout(prisma, stripe.client, id, HOLD_DONE)).status, "failed");
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 4, processing: 0, paid: 0, recovery: 0, hold: false });
    assert.deepEqual(await statuses(prisma), { "earning-a": "APPROVED" });
    assert.equal((await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).ok, true);

    stripe.state.mode = "ok";
    await processAffiliatePayouts(prisma, stripe.client, new Date(HOLD_DONE.getTime() + 7 * 3600 * 1000));
    await prisma.$transaction((transaction) => reverseAffiliateEarning(transaction, "item-a", "refund-b", new Prisma.Decimal(4)));
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 0, processing: 0, paid: 4, recovery: 4, hold: false });
    assert.equal((await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).ok, true);
  });
});

test("a reversed Stripe transfer returns earnings to approved and holds payouts", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 5);
    await approveAll(prisma);
    await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    const transfer = stripe.transfers[0];

    assert.equal(await handleAffiliateTransferEvent(prisma, { ...transfer, amount_reversed: 200 }, HOLD_DONE), true);
    assert.equal((await wallet(prisma)).hold, true);
    assert.equal((await prisma.affiliatePayout.findFirstOrThrow()).status, "PAID");
    await releaseAffiliatePayoutHold(prisma, "affiliate");

    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal(await handleAffiliateTransferEvent(prisma, { ...transfer, reversed: true, amount_reversed: 500 }, HOLD_DONE), true);
    }
    assert.equal((await prisma.affiliatePayout.findFirstOrThrow()).status, "REVERSED");
    assert.deepEqual(await wallet(prisma), { pending: 0, approved: 5, processing: 0, paid: 0, recovery: 0, hold: true });
    assert.deepEqual(await statuses(prisma), { "earning-a": "APPROVED" });
    assert.equal(await prisma.affiliateEarningEntry.count({ where: { type: "PAYOUT_REVERSAL" } }), 1);
    assert.equal(await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE).then((result) => result.claimed), 0);
    assert.deepEqual((await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).issues.map((issue) => issue.kind), ["PAYOUT_HOLD"]);
    await releaseAffiliatePayoutHold(prisma, "affiliate");
    assert.equal((await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).paid, 1);
    assert.equal((await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).ok, true);
  });
});

test("reconciliation reports wallet, ledger and Stripe drift", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 5);
    await approveAll(prisma);
    await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    stripe.transfers[0].amount = 400;
    await db.exec(`UPDATE "AffiliateWallet" SET "paidBalance" = 6; DELETE FROM "AffiliateEarningEntry" WHERE "type" = 'PAYOUT'`);
    const kinds = (await reconcileAffiliatePayouts(prisma, stripe.client, HOLD_DONE)).issues.map((issue) => issue.kind);
    assert.deepEqual([...new Set(kinds)].sort(), ["LEDGER_MISMATCH", "STRIPE_MISMATCH", "WALLET_MISMATCH"]);
  });
});

test("approval still works when payout processing has not run", async () => {
  await withDb(async ({ db, prisma }) => {
    await seed(db, "a", 5);
    assert.equal(await prisma.$transaction((transaction) => approveAffiliateEarning(transaction, "earning-a", HOLD_DONE)), true);
    assert.equal((await wallet(prisma)).approved, 5);
  });
});

test("resolve refuses to release an unknown outcome inside the idempotency window", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 5);
    await approveAll(prisma);
    stripe.state.mode = "timeout-before-create";
    await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    const payout = await prisma.affiliatePayout.findFirstOrThrow();
    const soon = new Date(HOLD_DONE.getTime() + 3600 * 1000);
    await assert.rejects(resolveAffiliatePayout(prisma, stripe.client, payout.id, soon), /idempotency window|still in progress/);
    assert.equal((await prisma.affiliatePayout.findUniqueOrThrow({ where: { id: payout.id } })).status, "PROCESSING");
  });
});

test("a transfer that lands for a released payout holds the affiliate", async () => {
  await withDb(async ({ db, prisma }) => {
    const stripe = fakeStripe();
    await seed(db, "a", 5);
    await approveAll(prisma);
    stripe.state.mode = "timeout-before-create";
    await processAffiliatePayouts(prisma, stripe.client, HOLD_DONE);
    const payout = await prisma.affiliatePayout.findFirstOrThrow();
    const later = new Date(HOLD_DONE.getTime() + 24 * 3600 * 1000);
    await retryAffiliatePayout(prisma, stripe.client, payout.id, later);
    assert.equal((await prisma.affiliatePayout.findUniqueOrThrow({ where: { id: payout.id } })).status, "FAILED");
    const stray = { id: "tr_stray", amount: 500, currency: "usd", reversed: false, amount_reversed: 0, destination: payout.stripeAccountId, metadata: { affiliatePayoutId: payout.id } };
    assert.equal(await handleAffiliateTransferEvent(prisma, stray as never, later), true);
    assert.equal((await wallet(prisma)).hold, true);
    assert.equal(await prisma.affiliatePayoutEvent.count({ where: { payoutId: payout.id, type: "STRAY_TRANSFER" } }), 1);
  });
});
