import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { syncAffiliateStripeAccount } from "./affiliate-stripe-connect";

test("affiliate Stripe accounts are bound to verified affiliates and webhook updates use the saved account ID", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`
      CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'VENDOR', 'ADMIN', 'AFFILIATE');
      CREATE TABLE "User" ("id" text PRIMARY KEY, "role" "Role" NOT NULL, "isActive" boolean NOT NULL, "emailVerified" timestamp);
      INSERT INTO "User" VALUES
        ('affiliate', 'AFFILIATE', true, now()),
        ('other', 'AFFILIATE', true, now()),
        ('unverified', 'AFFILIATE', true, NULL),
        ('disabled', 'AFFILIATE', false, now()),
        ('customer', 'CUSTOMER', true, now());
    `);
    await db.exec(await readFile("prisma/migrations/20261111010000_affiliate_payout_account/migration.sql", "utf8"));
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    const account = {
      id: "acct_affiliate", details_submitted: false, payouts_enabled: false,
      capabilities: { transfers: "pending" as const }, metadata: { affiliateUserId: "other" }
    };
    for (const id of ["unverified", "disabled", "customer"]) {
      await assert.rejects(syncAffiliateStripeAccount(prisma, account, id), /active, verified/);
    }
    assert.equal(await syncAffiliateStripeAccount(prisma, account), false);
    assert.equal(await syncAffiliateStripeAccount(prisma, account, "affiliate"), true);
    assert.equal(await syncAffiliateStripeAccount(prisma, account, "affiliate"), true);
    await assert.rejects(syncAffiliateStripeAccount(prisma, account, "other"), /does not match/);
    await assert.rejects(syncAffiliateStripeAccount(prisma, { ...account, id: "acct_other" }, "affiliate"), /does not match/);
    const ready = { ...account, details_submitted: true, payouts_enabled: true, capabilities: { transfers: "active" as const } };
    assert.equal(await syncAffiliateStripeAccount(prisma, ready), true);
    const stored = await prisma.affiliatePayoutAccount.findUniqueOrThrow({ where: { userId: "affiliate" } });
    assert.equal(stored.stripeAccountId, account.id);
    assert.equal(stored.detailsSubmitted, true);
    assert.equal(stored.payoutsEnabled, true);
    assert.equal(stored.transfersEnabled, true);
    assert.equal(await prisma.affiliatePayoutAccount.count(), 1);
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
});
