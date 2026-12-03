import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { Prisma, PrismaClient } from "@prisma/client";
import { reverseAffiliateEarning } from "./affiliate-refund";

test("affiliate refund reversals update the correct wallet balances and remain idempotent", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`
      CREATE TABLE "User" ("id" text PRIMARY KEY);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY);
      INSERT INTO "User" VALUES ('pending'),('approved'),('paid'),('underfunded');
      INSERT INTO "OrderItem" VALUES ('p'),('a'),('d'),('u');
    `);
    await db.exec(await readFile("prisma/migrations/20261111020000_affiliate_earning_foundation/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261111060000_affiliate_payouts/migration.sql", "utf8"));
    await db.exec(`
      INSERT INTO "AffiliateWallet" ("affiliateId","pendingBalance","approvedBalance","paidBalance","updatedAt")
        VALUES ('pending',3,0,0,now()),('approved',0,3,0,now()),('paid',0,0,3,now()),('underfunded',0,0,0,now());
      INSERT INTO "AffiliateEarning" ("id","orderItemId","affiliateId","amount","status","updatedAt")
        VALUES ('ep','p','pending',3,'PENDING',now()),('ea','a','approved',3,'APPROVED',now()),
        ('ed','d','paid',3,'PAID',now()),('eu','u','underfunded',3,'PENDING',now());
    `);
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    const reverse = (item: string, id: string, amount: string) => prisma!.$transaction(
      (transaction) => reverseAffiliateEarning(transaction, item, id, new Prisma.Decimal(amount))
    );
    for (const item of ["p", "a", "d"]) {
      await reverse(item, `refund-${item}`, "0.75");
      await reverse(item, `refund-${item}`, "0.75");
      await assert.rejects(reverse(item, `refund-${item}`, "0.76"), /does not match/);
    }
    assert.equal(Number((await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "pending" } })).pendingBalance), 2.25);
    assert.equal(Number((await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "approved" } })).approvedBalance), 2.25);
    const paid = await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "paid" } });
    assert.equal(Number(paid.paidBalance), 3);
    assert.equal(Number(paid.recoveryBalance), 0.75);
    assert.equal(await prisma.affiliateEarningEntry.count(), 3);
    await assert.rejects(reverse("u", "unfunded", "1"), /wallet does not cover/);
    await assert.rejects(reverse("p", "too-much", "3"), /exceeds/);
    await assert.rejects(prisma.$transaction(async (transaction) => {
      await reverseAffiliateEarning(transaction, "p", "rolled-back", new Prisma.Decimal("1"));
      throw new Error("cancel settlement");
    }), /cancel settlement/);
    assert.equal(Number((await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "pending" } })).pendingBalance), 2.25);
    await reverse("p", "remaining", "2.25");
    assert.equal((await prisma.affiliateEarning.findUniqueOrThrow({ where: { orderItemId: "p" } })).status, "REVERSED");
    assert.equal(Number((await prisma.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: "pending" } })).pendingBalance), 0);
    await reverse("p", "remaining", "2.25");
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
});
