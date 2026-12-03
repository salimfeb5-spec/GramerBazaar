/**
 * Upgrade test on real PostgreSQL: a database already running Steps 1–2 (with CJ data) receives the
 * Steps 3–6 migration. Data must survive, new columns get safe defaults, the money CHECKs hold, the
 * migration re-runs safely, and the previous app version (Step 2 code) still works against the new
 * schema (rollback = redeploy the old code, no down-migration needed).
 * Runs only when CJ_TEST_ADMIN_URL (a postgres URL with CREATE DATABASE rights) is set.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import pg from "pg";

const adminUrl = process.env.CJ_TEST_ADMIN_URL;
const opts = { skip: adminUrl ? false : "set CJ_TEST_ADMIN_URL to run" };
const STEP3 = "20261201000000_cj_orders_jobs";
const dbName = `cj_upgrade_${process.pid}`;
let client: pg.Client;

const dir = path.join(process.cwd(), "prisma/migrations");
const migrations = readdirSync(dir).filter((name) => statSync(path.join(dir, name)).isDirectory()).sort();
const sql = (name: string) => readFileSync(path.join(dir, name, "migration.sql"), "utf8");

before(async () => {
  if (!adminUrl) return;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
  const target = new URL(adminUrl);
  target.pathname = `/${dbName}`;
  client = new pg.Client({ connectionString: target.toString() });
  await client.connect();
  for (const name of migrations.filter((entry) => entry < STEP3)) await client.query(sql(name));
});
after(async () => {
  await client?.end();
  if (!adminUrl) return;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
  await admin.end();
});

test("upgrade: Step 1–2 data survives the Step 3–6 migration with safe defaults", opts, async () => {
  assert.ok(migrations.includes(STEP3));
  await client.query(`INSERT INTO "User" ("id","email","updatedAt") VALUES ('u1','u1@example.com',now())`);
  await client.query(`INSERT INTO "Category" ("id","name","slug") VALUES ('c1','Cat','cat')`);
  await client.query(`INSERT INTO "Vendor" ("id","userId","name","slug","updatedAt") VALUES ('v1','u1','GramerBazaar Official Store','gramerbazaar-official-store',now())`);
  await client.query(`INSERT INTO "Product" ("id","name","slug","description","price","stock","sku","image","categoryId","vendorId","updatedAt") VALUES ('p1','Case','case','d',35,10,'SKU-1','/i.png','c1','v1',now())`);
  await client.query(`INSERT INTO "CjConnection" ("id","status","enabled","officialVendorId","updatedAt") VALUES ('default','CONNECTED',true,'v1',now())`);
  await client.query(`INSERT INTO "CjProductLink" ("id","productId","cjPid","warehouseCountry","cjProductCost","estShippingCost","markupPercentUsed","updatedAt") VALUES ('l1','p1','PID1','US',20,5,40,now())`);
  await client.query(`INSERT INTO "Order" ("id","orderNumber","userId","subtotal","shipping","total","recipientName","phone","addressLine","city","paymentMethod","updatedAt") VALUES ('o1','MUB-1','u1',35,0,35,'N','1','A','C','STRIPE',now())`);
  await client.query(`INSERT INTO "CjOrder" ("id","orderId","status","customerAmount","updatedAt") VALUES ('co1','o1','QUEUED',35,now())`);

  await client.query(sql(STEP3));
  await client.query(sql(STEP3)); // idempotent re-run

  const connection = (await client.query(`SELECT "status","enabled","officialVendorId","emergencyStop","workerLeaseUntil" FROM "CjConnection"`)).rows[0];
  assert.deepEqual(connection, { status: "CONNECTED", enabled: true, officialVendorId: "v1", emergencyStop: false, workerLeaseUntil: null });
  const link = (await client.query(`SELECT "cjPid","salesPaused","usStockTotal" FROM "CjProductLink"`)).rows[0];
  assert.deepEqual(link, { cjPid: "PID1", salesPaused: false, usStockTotal: 0 });
  const order = (await client.query(`SELECT "status","customerAmount"::text AS amount,"estimatedCost","attentionReason" FROM "CjOrder"`)).rows[0];
  assert.deepEqual(order, { status: "QUEUED", amount: "35.00", estimatedCost: null, attentionReason: null });
  assert.equal((await client.query(`SELECT count(*)::int AS n FROM "CjJob"`)).rows[0].n, 0);
});

test("upgrade: money CHECKs and queue constraints are enforced by the database", opts, async () => {
  await assert.rejects(client.query(`UPDATE "CjOrder" SET "status"='PAYING',"payStartedAt"=now() WHERE "id"='co1'`), /pay_requires_approval/);
  await assert.rejects(client.query(`UPDATE "CjOrder" SET "approvedAt"=now(),"paidAt"=now() WHERE "id"='co1'`), /paid_by_admin/);
  await assert.rejects(client.query(`UPDATE "CjOrder" SET "status"='WHATEVER' WHERE "id"='co1'`), /CjOrder_status_check/);
  await client.query(`INSERT INTO "CjJob" ("id","type","dedupeKey","updatedAt") VALUES ('j1','SYNC_STOCK','k',now())`);
  await assert.rejects(client.query(`INSERT INTO "CjJob" ("id","type","dedupeKey","updatedAt") VALUES ('j2','SYNC_STOCK','k',now())`), /CjJob_open_dedupeKey_key/);
  await client.query(`UPDATE "CjJob" SET "status"='DONE' WHERE "id"='j1'`);
  await client.query(`INSERT INTO "CjJob" ("id","type","dedupeKey","updatedAt") VALUES ('j3','SYNC_STOCK','k',now())`); // allowed once the first is finished
});

test("rollback: Step 2 code paths (old columns and statuses) keep working on the new schema", opts, async () => {
  // Step 2 wrote these exact shapes; they must still be accepted after the upgrade.
  await client.query(`UPDATE "CjProductLink" SET "syncStatus"='OUT_OF_STOCK',"usStockTotal"=3 WHERE "id"='l1'`);
  await client.query(`INSERT INTO "CjLog" ("id","kind","level","message") VALUES ('g1','INVENTORY_SYNC','INFO','ok')`);
  await client.query(`UPDATE "CjOrder" SET "status"='NEEDS_ATTENTION' WHERE "id"='co1'`);
  const count = (await client.query(`SELECT count(*)::int AS n FROM "CjOrder" WHERE "status"='NEEDS_ATTENTION'`)).rows[0].n;
  assert.equal(count, 1);
});
