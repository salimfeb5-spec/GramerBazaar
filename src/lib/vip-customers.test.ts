import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vipGrantQuery } from "./vip-customers";

test("VIP backfill and automatic qualification exclude unpaid, cancelled and refunded orders and remain permanent", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE "User" ("id" text PRIMARY KEY, "role" text NOT NULL);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "userId" text, "paymentStatus" text, "status" text);
      CREATE TABLE "ReturnCase" ("id" text PRIMARY KEY, "orderId" text);
      CREATE TABLE "StripeRefundRecord" ("caseId" text, "status" text);
      CREATE TABLE "DeliveryDispute" ("id" text PRIMARY KEY, "orderId" text);
      CREATE TABLE "DeliveryDisputeRefund" ("disputeId" text, "status" text);
      INSERT INTO "User" VALUES ('qualified', 'CUSTOMER'), ('not-yet', 'CUSTOMER'), ('vendor', 'VENDOR');
      INSERT INTO "Order" SELECT 'q' || n, 'qualified', 'PAID', 'RETURN_WINDOW_ACTIVE' FROM generate_series(1,5) n;
      INSERT INTO "Order" SELECT 'n' || n, 'not-yet', 'PAID', 'COMPLETED' FROM generate_series(1,4) n;
      INSERT INTO "Order" VALUES ('unpaid', 'not-yet', 'PENDING', 'DELIVERED'), ('cancelled', 'not-yet', 'PAID', 'CANCELLED'), ('refunded', 'not-yet', 'PAID', 'DELIVERED');
      INSERT INTO "ReturnCase" VALUES ('r', 'refunded');
      INSERT INTO "StripeRefundRecord" VALUES ('r', 'succeeded');
      INSERT INTO "Order" SELECT 'v' || n, 'vendor', 'PAID', 'DELIVERED' FROM generate_series(1,5) n;
    `);
    await db.exec(await readFile("prisma/migrations/20261110040000_vip_customers/migration.sql", "utf8"));
    let rows = await db.query<{ id: string; vip: boolean }>(`SELECT "id", "vipGrantedAt" IS NOT NULL AS vip FROM "User" ORDER BY "id"`);
    assert.deepEqual(rows.rows, [{ id: "not-yet", vip: false }, { id: "qualified", vip: true }, { id: "vendor", vip: false }]);
    await db.exec(`INSERT INTO "Order" VALUES ('fifth', 'not-yet', 'PAID', 'DELIVERED'); UPDATE "Order" SET "paymentStatus" = 'REFUNDED' WHERE "id" = 'q1';`);
    const query = vipGrantQuery("not-yet");
    await db.query(query.text, query.values);
    const repeat = vipGrantQuery();
    await db.query(repeat.text, repeat.values);
    rows = await db.query<{ id: string; vip: boolean }>(`SELECT "id", "vipGrantedAt" IS NOT NULL AS vip FROM "User" ORDER BY "id"`);
    assert.deepEqual(rows.rows, [{ id: "not-yet", vip: true }, { id: "qualified", vip: true }, { id: "vendor", vip: false }]);
  } finally { await db.close(); }
});
