/**
 * Steps 3–6 end-to-end on real PostgreSQL (all migrations) + the mock CJ API:
 * paid order → queued → CJ order created unpaid → approve → pay (admin only) → shipped → delivered,
 * plus failure paths (lost responses, rejections, refunds, emergency stop, retries) and concealment.
 * Runs only when CJ_TEST_DATABASE_URL is set and the driver-adapter test client exists.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { createMockCj } from "@/lib/cj/testing/mock-cj";
import { catalogFixtures, PHONE_CASE_PID, SPATULA_PID } from "@/lib/cj/testing/fixtures";
import { cjRequest } from "@/lib/cj/client";
import type { CjCall } from "@/lib/cj/catalog";
import { importCjProduct } from "@/lib/cj/import";
import { approveCjOrder, cancelCjOrder, CjOrderActionError, createCjOrderRemote, payCjOrder, queueCjOrderForPaidOrder, retryCjOrderCreation, syncCjOrder, type CjOrderDeps } from "@/lib/cj/orders";
import { enqueueCjJob, runCjWorker, retryCjJob, CjJobPermanentError } from "@/lib/cj/jobs";
import { handleCjWebhook, signCjWebhook } from "@/lib/cj/webhook";
import { setCjEmergencyStop } from "@/lib/cj/control";
import { cjProfitReport } from "@/lib/cj/reports";
import { findCjTraces } from "@/lib/cj/sanitize";
import { noPayoutVendorIds } from "@/lib/cj/payout-guard";

const url = process.env.CJ_TEST_DATABASE_URL;
const clientDir = path.join(process.cwd(), "node_modules/.prisma-test/client");
const enabled = Boolean(url && existsSync(clientDir));
const opts = { skip: enabled ? false : "set CJ_TEST_DATABASE_URL (and generate the test client) to run" };

/* eslint-disable @typescript-eslint/no-explicit-any */
let db: any;
const cj = createMockCj({ catalog: catalogFixtures() });
let call: CjCall;
const logs: Array<{ kind: string; level: string; message: string }> = [];
const log = (async (kind: string, level: string, message: string) => { logs.push({ kind, level, message }); }) as any;
const adminNotes: string[] = [];
const emails: Array<{ carrier: string; trackingNumber: string; status: string; vendorName: string; trackingUrl: string | null }> = [];
const returnWindows: string[] = [];
const OPEN_ID = "987654";
let deps: CjOrderDeps;
let customerId = "";
let adminId = "";
let localVendorId = "";
let seq = 0;

const fetchImage: typeof fetch = async (input) => {
  const body = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#22aa66" } }).png().toBuffer();
  const response = new Response(new Uint8Array(body), { headers: { "content-type": "image/png" } });
  Object.defineProperty(response, "url", { value: String(input) });
  return response;
};

async function paidOrder(lines: Array<{ productId: string; variantIndex?: number; quantity: number; vendorId?: string }>, overrides: Record<string, unknown> = {}) {
  seq += 1;
  const items = [];
  for (const line of lines) {
    const product = await db.product.findUnique({ where: { id: line.productId }, include: { productVariants: { orderBy: { sku: "asc" } } } });
    const variant = line.variantIndex === undefined ? null : product.productVariants[line.variantIndex];
    const unit = Number(product.price) + Number(variant?.priceAdjustment ?? 0);
    items.push({ productId: product.id, productVariantId: variant?.id ?? null, productName: product.name, unitPrice: unit, quantity: line.quantity, vendorId: line.vendorId ?? product.vendorId, vendorEarnings: unit * line.quantity });
  }
  const subtotal = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  return db.order.create({
    data: {
      orderNumber: `MUB-T${1000 + seq}`, userId: customerId, status: "PAID", paymentStatus: "PAID", paidAt: new Date(),
      subtotal, shipping: 0, total: subtotal, recipientName: "Jane Buyer", phone: "+1 (215) 555-0100", addressLine: "1 Market St", city: "Philadelphia", state: "PA", postalCode: "19103", country: "US", paymentMethod: "STRIPE",
      ...overrides,
      items: { create: items }
    }
  });
}

const handlers = () => ({
  CREATE_ORDER: async (job: any) => ({ result: await createCjOrderRemote(deps, job.payload.cjOrderRowId) }),
  SYNC_ORDER: async (job: any) => ({ result: await syncCjOrder(deps, job.payload.cjOrderRowId) })
});
const worker = (options: Record<string, unknown> = {}) => runCjWorker({ db, handlers: handlers() as any, log, notifyAdmins: async (title: string, body: string) => { adminNotes.push(`${title}: ${body}`); } }, { budgetMs: 20_000, ...options });

before(async () => {
  if (!enabled) return;
  const { PrismaClient } = await import(clientDir);
  // Test-only dependency, resolved at runtime (not installed in production builds).
  const adapterModule: string = "@prisma/adapter-pg";
  const { PrismaPg } = await import(adapterModule);
  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  await db.category.createMany({ data: [{ name: "Phone Accessories", slug: "phone-accessories" }, { name: "Home & Kitchen", slug: "home-kitchen" }] });
  customerId = (await db.user.create({ data: { email: "buyer@example.com", name: "Jane Buyer" } })).id;
  adminId = (await db.user.create({ data: { email: "admin@example.com", name: "Admin", role: "ADMIN" } })).id;
  const localUser = await db.user.create({ data: { email: "seller@example.com", name: "Local Seller", role: "VENDOR" } });
  localVendorId = (await db.vendor.create({ data: { userId: localUser.id, name: "Local Seller Shop", slug: "local-seller-shop", isApproved: true } })).id;
  const tokens = await cjRequest<{ accessToken: string }>("/authentication/getAccessToken", { method: "POST", body: { apiKey: cj.validApiKey }, fetchImpl: cj.fetchImpl, unthrottled: true });
  call = (p, o) => cjRequest(p, { ...o, accessToken: tokens.accessToken, fetchImpl: cj.fetchImpl, unthrottled: true, sleep: async () => undefined });
  await importCjProduct({ db, call, fetchImage, log }, { pid: PHONE_CASE_PID });
  await importCjProduct({ db, call, fetchImage, log }, { pid: SPATULA_PID });
  await db.cjConnection.update({ where: { id: "default" }, data: { status: "CONNECTED", enabled: true } });
  deps = {
    db, call, log, env: { CJ_ORDER_SANDBOX: "true" },
    notifyAdmins: async (title, body) => { adminNotes.push(`${title}: ${body}`); },
    tracking: {
      sendShipmentEmail: async (input) => { emails.push(input); },
      startReturnWindow: async (tx, orderId) => { returnWindows.push(orderId); await tx.order.update({ where: { id: orderId }, data: { status: "RETURN_WINDOW_ACTIVE" } }); return true; }
    }
  };
});
after(async () => { await db?.$disconnect(); });

const product = (pid: string) => db.product.findFirst({ where: { cjLink: { cjPid: pid } } });
const cjRow = (orderId: string) => db.cjOrder.findUnique({ where: { orderId } });

let happyOrderId = "";

test("paid order with CJ + local items: only CJ lines are queued, with customer amount and estimate", opts, async () => {
  const phone = await product(PHONE_CASE_PID);
  const localProduct = await db.product.create({ data: { name: "Local Mug", slug: "local-mug", description: "Mug", price: 12, stock: 5, sku: "LOCAL-MUG-1", image: "/local-mug.png", categoryId: phone.categoryId, vendorId: localVendorId, isActive: true, isApproved: true, approvalStatus: "APPROVED" } });
  const order = await paidOrder([{ productId: phone.id, variantIndex: 0, quantity: 2 }, { productId: localProduct.id, quantity: 1 }]);
  happyOrderId = order.id;
  const queued = await queueCjOrderForPaidOrder(db, order.id, log);
  assert.equal(queued?.created, true);
  assert.equal((await queueCjOrderForPaidOrder(db, order.id, log))?.created, false, "idempotent: second payment event does nothing");
  const row = await cjRow(order.id);
  assert.equal(row.status, "QUEUED");
  assert.equal(Number(row.customerAmount), 70, "2 × $35 phone case; the local mug is not a CJ line");
  assert.equal(Number(row.estimatedCost), 45, "2 × $20 + $5 shipping estimate");
  assert.equal(row.lineItems.length, 1);
  assert.equal(row.lineItems[0].vid, "V-CASE-BLACK-S");
  assert.equal(await db.cjJob.count({ where: { type: "CREATE_ORDER", status: "PENDING" } }), 1);
  assert.equal(await queueCjOrderForPaidOrder(db, (await paidOrder([{ productId: localProduct.id, quantity: 1 }])).id, log), null, "orders without CJ items are ignored");
});

test("payout rule: the Official Store is excluded from vendor payouts; local vendors are not", opts, async () => {
  const excluded = await noPayoutVendorIds(db);
  const official = await db.vendor.findFirst({ where: { slug: "gramerbazaar-official-store" } });
  assert.deepEqual(excluded, [official.id]);
  const payable = await db.orderItem.findMany({ where: { orderId: happyOrderId, vendorId: { not: null, notIn: excluded }, vendorEarnings: { gt: 0 } }, select: { vendorId: true } });
  assert.deepEqual(payable.map((item: any) => item.vendorId), [localVendorId]);
});

test("worker creates the CJ order unpaid (payType 3, sandbox, USA warehouse) and stops for approval", opts, async () => {
  const run = await worker();
  assert.equal(run.ran, true);
  assert.equal(run.succeeded, 1);
  const row = await cjRow(happyOrderId);
  assert.equal(row.status, "CREATED");
  assert.ok(row.cjOrderId);
  assert.equal(Number(row.cjCost), 45, "CJ priced: 2 × $20 + $5 postage");
  const sent = [...cj.state.orders.values()].find((order) => order.orderId === row.cjOrderId)!;
  assert.equal(sent.body.payType, 3, "create only — no payment");
  assert.equal(sent.body.isSandbox, 1);
  assert.equal(sent.body.fromCountryCode, "US");
  assert.equal(sent.body.shippingProvince, "PA");
  assert.equal(sent.body.logisticName, "USPS+");
  assert.equal(sent.paidTimes, 0);
  assert.ok(adminNotes.some((note) => note.startsWith("CJ order awaiting approval")));
});

test("pay is impossible before approval; approval and exact-amount confirmation are required", opts, async () => {
  const row = await cjRow(happyOrderId);
  await assert.rejects(payCjOrder(deps, row.id, adminId, { confirmAmount: 45 }), (error: unknown) => error instanceof CjOrderActionError && /Approve/.test(error.message));
  await assert.rejects(db.cjOrder.update({ where: { id: row.id }, data: { paidAt: new Date(), paidById: adminId } }), "database CHECK: paid requires approval");
  await approveCjOrder(deps, row.id, adminId);
  await assert.rejects(payCjOrder(deps, row.id, adminId, { confirmAmount: 40 }), /now \$45\.00/);
  const result = await payCjOrder(deps, row.id, adminId, { confirmAmount: 45 });
  assert.equal(result.status, "PAID");
  const paid = await cjRow(happyOrderId);
  assert.equal(paid.paidById, adminId);
  assert.equal([...cj.state.orders.values()].find((order) => order.orderId === paid.cjOrderId)!.paidTimes, 1);
  await assert.rejects(payCjOrder(deps, row.id, adminId, { confirmAmount: 45 }), /cannot be paid/, "double pay blocked");
  assert.ok(logs.some((entry) => entry.kind === "AUDIT" && /Pay CJ order clicked/.test(entry.message)));
});

test("tracking: CJ ships → existing Shipment for the Official Store with USPS, no CJ text; delivered → return window", opts, async () => {
  const row = await cjRow(happyOrderId);
  const mockOrder = [...cj.state.orders.values()].find((order) => order.orderId === row.cjOrderId)!;
  mockOrder.status = "SHIPPED";
  mockOrder.trackNumber = "CJPKL7012345678US";
  mockOrder.trackingProvider = "CJPacket";
  cj.state.tracking.set("CJPKL7012345678US", { trackingNumber: "CJPKL7012345678US", logisticName: "CJPacket US", lastMileCarrier: "USPS", lastTrackNumber: "9400111899223197428490", trackingStatus: "In transit" });
  const synced = await syncCjOrder(deps, row.id);
  assert.equal(synced.status, "SHIPPED");
  const official = await db.vendor.findFirst({ where: { slug: "gramerbazaar-official-store" } });
  const shipment = await db.shipment.findUnique({ where: { orderId_vendorId: { orderId: happyOrderId, vendorId: official.id } } });
  assert.equal(shipment.carrier, "USPS");
  assert.equal(shipment.courierName, "USPS");
  assert.equal(shipment.trackingNumber, "9400111899223197428490", "customer gets the last-mile USPS number");
  assert.match(shipment.trackingUrl, /^https:\/\/tools\.usps\.com\//);
  assert.equal((await db.order.findUnique({ where: { id: happyOrderId } })).status, "SHIPPED");
  const notes = await db.notification.findMany({ where: { orderId: happyOrderId } });
  // Everything a customer can see (the tracking URL is the carrier's own, checked above).
  const customerFacing = JSON.stringify({ shipment: [shipment.carrier, shipment.courierName, shipment.trackingNumber, shipment.shippingNotes], notes: notes.map((note: any) => [note.title, note.message, note.href]), emails: emails.map(({ trackingUrl: _url, ...rest }) => rest) });
  assert.deepEqual(findCjTraces(customerFacing, [row.cjOrderId, PHONE_CASE_PID, "V-CASE-BLACK-S"]), []);
  assert.doesNotMatch(`${customerFacing} ${shipment.trackingUrl}`, /cjpacket|cjdropshipping|CJ-ORD/i);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].vendorName, "GramerBazaar Official Store");
  await syncCjOrder(deps, row.id);
  assert.equal(emails.length, 1, "no duplicate shipment email on resync");
  mockOrder.status = "DELIVERED";
  const delivered = await syncCjOrder(deps, row.id);
  assert.equal(delivered.status, "DELIVERED");
  const after = await db.shipment.findUnique({ where: { id: shipment.id } });
  assert.equal(after.status, "DELIVERED");
  assert.ok(after.deliveredAt);
  assert.deepEqual(returnWindows, [happyOrderId]);
  assert.equal(emails.at(-1)?.status, "DELIVERED");
});

test("carrier concealment: a CJ-only logistics name shows as Standard Shipping without a link", opts, async () => {
  const spatula = await product(SPATULA_PID);
  const order = await paidOrder([{ productId: spatula.id, quantity: 1 }]);
  await queueCjOrderForPaidOrder(db, order.id, log);
  await worker();
  const row = await cjRow(order.id);
  await approveCjOrder(deps, row.id, adminId);
  await payCjOrder(deps, row.id, adminId, { confirmAmount: Number(row.cjCost) });
  const mockOrder = [...cj.state.orders.values()].find((entry) => entry.orderId === row.cjOrderId)!;
  mockOrder.status = "SHIPPED";
  mockOrder.trackNumber = "CJPKL7099999999";
  await syncCjOrder(deps, row.id);
  const shipment = await db.shipment.findFirst({ where: { orderId: order.id } });
  assert.equal(shipment.carrier, "OTHER");
  assert.equal(shipment.courierName, "Standard Shipping");
  assert.equal(shipment.trackingUrl, null, "never a CJ tracking link");
});

test("failure: CJ response lost after creating → retry adopts the existing CJ order (no duplicate)", opts, async () => {
  const spatula = await product(SPATULA_PID);
  const order = await paidOrder([{ productId: spatula.id, quantity: 2 }]);
  await queueCjOrderForPaidOrder(db, order.id, log);
  const before = cj.state.orders.size;
  cj.state.dropResponse.add("/shopping/order/createOrderV2");
  const first = await worker();
  assert.equal(first.succeeded, 1, "the retried call gets ORDER_CODE_EXIST and adopts the order CJ already created");
  const row = await cjRow(order.id);
  assert.equal(row.status, "CREATED");
  assert.equal(cj.state.orders.size, before + 1, "exactly one CJ order");
});

test("failure: payment response lost → PAY_UNCONFIRMED, never re-paid; resync finds it paid", opts, async () => {
  const spatula = await product(SPATULA_PID);
  const order = await paidOrder([{ productId: spatula.id, quantity: 1 }]);
  await queueCjOrderForPaidOrder(db, order.id, log);
  await worker();
  const row = await cjRow(order.id);
  await approveCjOrder(deps, row.id, adminId);
  cj.state.dropResponse.add("/shopping/pay/payBalance");
  await assert.rejects(payCjOrder(deps, row.id, adminId, { confirmAmount: Number(row.cjCost) }), /Do NOT pay again/);
  assert.equal((await cjRow(order.id)).status, "PAY_UNCONFIRMED");
  await assert.rejects(payCjOrder(deps, row.id, adminId, { confirmAmount: Number(row.cjCost) }), /cannot be paid/);
  await assert.rejects(cancelCjOrder(deps, row.id, adminId), /Resync first/);
  const synced = await syncCjOrder(deps, row.id);
  assert.equal(synced.status, "PAID");
  assert.equal([...cj.state.orders.values()].find((entry) => entry.orderId === row.cjOrderId)!.paidTimes, 1);
  assert.ok(adminNotes.some((note) => note.startsWith("CJ payment unconfirmed")));
});

test("failure: CJ refuses payment (insufficient balance, live order) → back to Approved, nothing paid", opts, async () => {
  const spatula = await product(SPATULA_PID);
  const order = await paidOrder([{ productId: spatula.id, quantity: 1 }]);
  await queueCjOrderForPaidOrder(db, order.id, log);
  const liveDeps = { ...deps, env: { CJ_ORDER_SANDBOX: "false" } };
  await createCjOrderRemote(liveDeps, (await cjRow(order.id)).id);
  const row = await cjRow(order.id);
  assert.equal(row.isSandbox, false);
  await approveCjOrder(deps, row.id, adminId);
  cj.state.balance = 1;
  await assert.rejects(payCjOrder(deps, row.id, adminId, { confirmAmount: Number(row.cjCost) }), /wallet balance is \$1\.00/);
  cj.state.balance = 1000;
  cj.state.failPath.set("/shopping/pay/payBalance", { code: 1600100, message: "Insufficient balance" });
  const v2Before = cj.calls.filter((entry) => entry.path.startsWith("/shopping/pay/payBalanceV2")).length;
  await assert.rejects(payCjOrder(deps, row.id, adminId, { confirmAmount: Number(row.cjCost) }), /refused the payment/);
  const back = await cjRow(order.id);
  assert.equal(back.status, "APPROVED");
  assert.equal(back.payStartedAt, null);
  assert.equal(cj.state.balance, 1000);
  assert.equal(cj.calls.filter((entry) => entry.path.startsWith("/shopping/pay/payBalanceV2")).length, v2Before, "no second payment attempt after a refusal");
  await payCjOrder(deps, row.id, adminId, { confirmAmount: Number(row.cjCost) });
  assert.equal(cj.state.balance, 1000 - Number(row.cjCost), "a later successful attempt pays once");
});

test("loss guard, customer refund and cancellation", opts, async () => {
  const phone = await product(PHONE_CASE_PID);
  const order = await paidOrder([{ productId: phone.id, variantIndex: 1, quantity: 1 }]);
  await queueCjOrderForPaidOrder(db, order.id, log);
  await worker();
  const row = await cjRow(order.id);
  // Simulate CJ raising the price above what the customer paid.
  [...cj.state.orders.values()].find((entry) => entry.orderId === row.cjOrderId)!.productAmount = 99;
  await syncCjOrder(deps, row.id);
  const priced = await cjRow(order.id);
  assert.equal(Number(priced.cjCost), 104);
  await approveCjOrder(deps, row.id, adminId);
  await assert.rejects(payCjOrder(deps, row.id, adminId, { confirmAmount: 104 }), /pay anyway/);
  // Customer refunded on GramerBazaar: pay refused, sync flags it, cancel deletes the unpaid CJ order.
  await db.order.update({ where: { id: order.id }, data: { paymentStatus: "REFUNDED", status: "REFUNDED" } });
  await assert.rejects(payCjOrder(deps, row.id, adminId, { confirmAmount: 104, allowLoss: true }), /Do not pay CJ/);
  const flagged = await syncCjOrder(deps, row.id);
  assert.equal(flagged.status, "NEEDS_ATTENTION");
  await cancelCjOrder(deps, row.id, adminId);
  assert.equal((await cjRow(order.id)).status, "CANCELLED");
  assert.equal([...cj.state.orders.values()].find((entry) => entry.orderId === row.cjOrderId)!.status, "CANCELLED");
});

test("failure: bad address → needs attention (permanent, no retry storm) → fixed → Retry works", opts, async () => {
  const spatula = await product(SPATULA_PID);
  const order = await paidOrder([{ productId: spatula.id, quantity: 1 }], { state: null });
  await queueCjOrderForPaidOrder(db, order.id, log);
  const run = await worker();
  assert.equal(run.dead, 1, "permanent errors go straight to Failed jobs");
  const row = await cjRow(order.id);
  assert.equal(row.status, "NEEDS_ATTENTION");
  assert.match(row.attentionReason, /missing state/);
  await db.order.update({ where: { id: order.id }, data: { state: "NJ" } });
  await retryCjOrderCreation(deps, row.id, adminId);
  await worker();
  assert.equal((await cjRow(order.id)).status, "CREATED");
});

test("queue: dedupe, backoff, dead letter + retry, single worker lease, stale lock recovery", opts, async () => {
  await db.cjJob.deleteMany({});
  assert.ok(await enqueueCjJob(db, "SYNC_STOCK", { dedupeKey: "k1" }));
  assert.equal(await enqueueCjJob(db, "SYNC_STOCK", { dedupeKey: "k1" }), null, "one open job per key");
  let calls = 0;
  const flaky = { SYNC_STOCK: async () => { calls += 1; throw new Error("CJ timeout"); } };
  const runFlaky = () => runCjWorker({ db, handlers: flaky as any, log }, { budgetMs: 5_000 });
  await runFlaky();
  let job = await db.cjJob.findFirst({ where: { dedupeKey: "k1" } });
  assert.equal(job.status, "PENDING");
  assert.ok(job.runAt > new Date(), "backoff");
  await db.cjJob.update({ where: { id: job.id }, data: { attempts: 4, maxAttempts: 5, runAt: new Date() } });
  await runFlaky();
  job = await db.cjJob.findUnique({ where: { id: job.id } });
  assert.equal(job.status, "DEAD");
  assert.equal(calls, 2);
  assert.equal(await retryCjJob(db, job.id), true);
  assert.equal((await db.cjJob.findUnique({ where: { id: job.id } })).status, "PENDING");
  // Lease: a second worker does not run while one holds it.
  await db.cjConnection.update({ where: { id: "default" }, data: { workerLeaseUntil: new Date(Date.now() + 60_000), workerLeaseId: "other" } });
  assert.equal((await runFlaky()).ran, false);
  await db.cjConnection.update({ where: { id: "default" }, data: { workerLeaseUntil: null, workerLeaseId: null } });
  // A job whose worker died (RUNNING with expired lock) is picked up again.
  await db.cjJob.deleteMany({});
  const stale = await enqueueCjJob(db, "SYNC_PRICE", { dedupeKey: "stale" });
  await db.cjJob.update({ where: { id: stale }, data: { status: "RUNNING", lockedUntil: new Date(Date.now() - 1000) } });
  const okRun = await runCjWorker({ db, handlers: { SYNC_PRICE: async () => ({ result: { ok: true } }) } as any, log }, { budgetMs: 5_000 });
  assert.equal(okRun.succeeded, 1);
  // Permanent error type.
  await enqueueCjJob(db, "SYNC_DETAILS", { dedupeKey: "perm" });
  const permRun = await runCjWorker({ db, handlers: { SYNC_DETAILS: async () => { throw new CjJobPermanentError("bad data"); } } as any, log }, { budgetMs: 5_000 });
  assert.equal(permRun.dead, 1);
});

test("webhooks: signature required, idempotent by messageId, queue the right resync", opts, async () => {
  await db.cjJob.deleteMany({});
  const row = await cjRow(happyOrderId);
  const body = JSON.stringify({ messageId: "msg-1", type: "LOGISTIC", messageType: "UPDATE", params: { orderId: row.cjOrderId, trackNumber: "X" } });
  const bad = await handleCjWebhook({ db, openId: OPEN_ID, log }, body, "bogus");
  assert.equal(bad.status, 401);
  const ok = await handleCjWebhook({ db, openId: OPEN_ID, log }, body, signCjWebhook(body, OPEN_ID));
  assert.equal(ok.status, 200);
  assert.equal(ok.jobs, 1);
  const dup = await handleCjWebhook({ db, openId: OPEN_ID, log }, body, signCjWebhook(body, OPEN_ID));
  assert.equal(dup.body.duplicate, true);
  assert.equal(await db.cjJob.count({ where: { type: "SYNC_ORDER" } }), 1);
  const stockBody = JSON.stringify({ messageId: "msg-2", type: "STOCK", messageType: "INCREASE", params: { vid: "V-SPATULA-1", storageNum: 3 } });
  const stock = await handleCjWebhook({ db, openId: OPEN_ID, log }, stockBody, signCjWebhook(stockBody, OPEN_ID));
  assert.equal(stock.jobs, 1);
  assert.equal(await db.cjJob.count({ where: { type: "SYNC_PRODUCT" } }), 1);
  const unknown = JSON.stringify({ messageId: "msg-3", type: "ORDER", messageType: "UPDATE", params: { orderId: "SOMEONE-ELSES" } });
  assert.equal((await handleCjWebhook({ db, openId: OPEN_ID, log }, unknown, signCjWebhook(unknown, OPEN_ID))).status, 200);
  assert.equal((await handleCjWebhook({ db, openId: null, log }, body, signCjWebhook(body, OPEN_ID))).status, 401, "no openId stored → reject");
});

test("emergency stop: queue paused, products paused and restored, audit logged", opts, async () => {
  await enqueueCjJob(db, "SYNC_STOCK", { dedupeKey: "during-stop" });
  const active = await db.product.count({ where: { cjLink: { isNot: null }, isActive: true } });
  const stop = await setCjEmergencyStop(db, { stop: true, reason: "test", pauseSales: true, actorId: adminId });
  assert.equal(stop.productsChanged, active);
  assert.equal(await db.product.count({ where: { cjLink: { isNot: null }, isActive: true } }), 0);
  const blocked = await worker();
  assert.equal(blocked.ran, false, "no worker during emergency stop");
  await setCjEmergencyStop(db, { stop: false, actorId: adminId });
  assert.equal(await db.product.count({ where: { cjLink: { isNot: null }, isActive: true } }), active);
});

test("profit report: revenue, CJ cost, profit by paid orders (sandbox opt-in)", opts, async () => {
  const report = await cjProfitReport(db, { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 86_400_000), includeSandbox: true });
  assert.ok(report.orders >= 4);
  assert.equal(report.profit, Math.round((report.revenue - report.cost) * 100) / 100);
  const happy = report.detail.find((row) => row.orderNumber === "MUB-T1001")!;
  assert.deepEqual([happy.customerAmount, happy.cjCost, happy.profit], [70, 45, 25]);
  const liveOnly = await cjProfitReport(db, { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 86_400_000) });
  assert.equal(liveOnly.orders, 1, "only the live (non-sandbox) order by default");
});
