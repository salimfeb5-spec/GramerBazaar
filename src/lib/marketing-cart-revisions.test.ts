import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { checkoutMarketingCartRevision, lockMarketingCart, recoverMarketingCartRevision, updateMarketingCartRevision } from "./marketing-cart-revisions";

test("cart revisions associate checkout and recovery with the exact cart, not a newer cart", async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  let prisma: PrismaClient | undefined;
  try {
    await db.exec(`CREATE TABLE "User" ("id" text PRIMARY KEY);
      CREATE TABLE "Order" ("id" text PRIMARY KEY);
      CREATE TABLE "CartItem" ("id" text PRIMARY KEY, "userId" text NOT NULL, "productId" text NOT NULL, "variantKey" text NOT NULL, "quantity" integer NOT NULL);
      INSERT INTO "User" VALUES ('customer'), ('other');`);
    await db.exec(await readFile("prisma/migrations/20261110180000_marketing_cart_revisions/migration.sql", "utf8"));
    await server.start();
    prisma = new PrismaClient({ datasourceUrl: `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1` });
    const client = prisma;
    const first = [{ productId: "product-a", quantity: 1, variant: "red" }];
    const second = [{ productId: "product-b", quantity: 2 }];

    async function save(lines: typeof first | typeof second) {
      await client.$transaction(async (transaction) => {
        await lockMarketingCart(transaction, "customer");
        await transaction.$executeRaw`DELETE FROM "CartItem" WHERE "userId" = 'customer'`;
        for (const [index, line] of lines.entries()) {
          await transaction.$executeRaw`INSERT INTO "CartItem" ("id", "userId", "productId", "variantKey", "quantity") VALUES (${`line-${index}`}, 'customer', ${line.productId}, ${"variant" in line ? line.variant : ""}, ${line.quantity})`;
        }
        await updateMarketingCartRevision(transaction, "customer", lines);
      });
    }

    await save(first);
    const firstState = await client.marketingCartState.findUniqueOrThrow({ where: { userId: "customer" } });
    assert.ok(firstState.revisionId);
    const firstId = firstState.revisionId;
    await save(first);
    assert.equal((await client.marketingCartState.findUniqueOrThrow({ where: { userId: "customer" } })).revisionId, firstId);
    const captured = await client.$transaction((transaction) => checkoutMarketingCartRevision(transaction, "customer", first));
    assert.equal(captured, firstId);
    assert.equal(await client.$transaction((transaction) => checkoutMarketingCartRevision(transaction, "customer", second)), null);
    await assert.rejects(client.$transaction(async (transaction) => {
      await lockMarketingCart(transaction, "customer");
      await updateMarketingCartRevision(transaction, "customer", second);
      throw new Error("simulate cart save failure");
    }), /simulate cart save failure/);
    assert.equal((await client.marketingCartState.findUniqueOrThrow({ where: { userId: "customer" } })).revisionId, firstId);
    assert.equal((await client.marketingCartRevision.findUniqueOrThrow({ where: { id: firstId } })).closedAt, null);
    await save(second);
    const secondId = (await client.marketingCartState.findUniqueOrThrow({ where: { userId: "customer" } })).revisionId;
    assert.ok(secondId);
    assert.notEqual(secondId, firstId);
    assert.ok((await client.marketingCartRevision.findUniqueOrThrow({ where: { id: firstId } })).closedAt);
    const wrongUser = await client.$transaction((transaction) => recoverMarketingCartRevision(transaction, "other", firstId));
    assert.equal(wrongUser.count, 0);
    const recovery = await client.$transaction((transaction) => recoverMarketingCartRevision(transaction, "customer", firstId));
    assert.equal(recovery.count, 1);
    assert.equal((await client.$transaction((transaction) => recoverMarketingCartRevision(transaction, "customer", firstId))).count, 0);
    assert.ok((await client.marketingCartRevision.findUniqueOrThrow({ where: { id: firstId } })).recoveredAt);
    assert.equal((await client.marketingCartRevision.findUniqueOrThrow({ where: { id: secondId } })).recoveredAt, null);
    assert.equal(await client.$transaction((transaction) => checkoutMarketingCartRevision(transaction, "customer", second)), secondId);
    await client.$executeRaw`DELETE FROM "CartItem" WHERE "userId" = 'customer'`;
    assert.equal(await client.$transaction((transaction) => checkoutMarketingCartRevision(transaction, "customer", second)), null);
    await save([]);
    assert.equal((await client.marketingCartState.findUniqueOrThrow({ where: { userId: "customer" } })).revisionId, null);
    assert.ok((await client.marketingCartRevision.findUniqueOrThrow({ where: { id: secondId } })).closedAt);
  } finally {
    await prisma?.$disconnect();
    await server.stop();
    await db.close();
  }
});
