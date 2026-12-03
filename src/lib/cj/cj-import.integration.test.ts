/**
 * Step 2 integration test: real PostgreSQL (all migrations applied) + mock CJ API.
 * Runs only when CJ_TEST_DATABASE_URL is set and the driver-adapter test client exists.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { createMockCj } from "@/lib/cj/testing/mock-cj";
import { catalogFixtures, CHINA_ONLY_PID, CLASH_PID, PHONE_CASE_PID, SPATULA_PID } from "@/lib/cj/testing/fixtures";
import { cjRequest } from "@/lib/cj/client";
import { searchCjProducts, type CjCall } from "@/lib/cj/catalog";
import { importCjProduct, CjImportError } from "@/lib/cj/import";
import { setCjProductPrice, syncCjProducts } from "@/lib/cj/sync";
import { findCjTraces } from "@/lib/cj/sanitize";
import { OFFICIAL_STORE_NAME } from "@/lib/cj/official-store";

const url = process.env.CJ_TEST_DATABASE_URL;
const clientDir = path.join(process.cwd(), "node_modules/.prisma-test/client");
const enabled = Boolean(url && existsSync(clientDir));
const opts = { skip: enabled ? false : "set CJ_TEST_DATABASE_URL (and generate the test client) to run" };

/* eslint-disable @typescript-eslint/no-explicit-any */
let db: any;
const cj = createMockCj({ catalog: catalogFixtures() });
const catalog = cj.catalog as any;
let call: CjCall;
const logs: Array<{ kind: string; level: string; message: string }> = [];
const log = (async (kind: string, level: string, message: string) => { logs.push({ kind, level, message }); }) as any;
let imageRequests = 0;
const fetchImage: typeof fetch = async (input) => {
  imageRequests += 1;
  const body = await sharp({ create: { width: 900, height: 900, channels: 3, background: "#cc3366" } }).png().toBuffer();
  const response = new Response(new Uint8Array(body), { headers: { "content-type": "image/png" } });
  Object.defineProperty(response, "url", { value: String(input) });
  return response;
};
const deps = () => ({ db, call, fetchImage, log });

before(async () => {
  if (!enabled) return;
  const { PrismaClient } = await import(clientDir);
  // Test-only dependency, resolved at runtime (not installed in production builds).
  const adapterModule: string = "@prisma/adapter-pg";
  const { PrismaPg } = await import(adapterModule);
  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  await db.category.createMany({ data: [{ name: "Phone Accessories", slug: "phone-accessories" }, { name: "Home & Kitchen", slug: "home-kitchen" }, { name: "Other", slug: "other" }] });
  const tokens = await cjRequest<{ accessToken: string }>("/authentication/getAccessToken", { method: "POST", body: { apiKey: cj.validApiKey }, fetchImpl: cj.fetchImpl, unthrottled: true });
  call = (p, o) => cjRequest(p, { ...o, accessToken: tokens.accessToken, fetchImpl: cj.fetchImpl, unthrottled: true });
});
after(async () => { await db?.$disconnect(); });

test("search: USA warehouse filter hides China-only products", opts, async () => {
  const us = await searchCjProducts(call, { keyword: "", countryCode: "US", minStock: 1 });
  const ids = us.items.map((item) => item.pid);
  assert.ok(ids.includes(PHONE_CASE_PID) && ids.includes(SPATULA_PID));
  assert.ok(!ids.includes(CHINA_ONLY_PID), "China-only product must not appear for the US warehouse");
  const any = await searchCjProducts(call, { keyword: "", countryCode: null, minStock: null });
  assert.ok(any.items.some((item) => item.pid === CHINA_ONLY_PID));
});

test("single import: priced, re-hosted images, clean description, Official Store vendor, admin-only CJ link", opts, async () => {
  const before = imageRequests;
  const result = await importCjProduct(deps(), { pid: PHONE_CASE_PID });
  const product = await db.product.findUnique({ where: { id: result.productId }, include: { vendor: true, category: true, productVariants: { orderBy: { sku: "asc" } }, cjLink: { include: { variants: true } } } });
  assert.equal(product.name, "Shockproof Clear Phone Case");
  assert.equal(Number(product.price), 35, "($20 + $5) × 1.40");
  assert.equal(product.vendor.name, OFFICIAL_STORE_NAME);
  assert.equal(product.vendor.name, "GramerBazaar Official Store");
  assert.equal(product.category.name, "Phone Accessories");
  assert.equal(product.status, "ACTIVE");
  assert.equal(product.stock, 37);
  assert.equal(product.productVariants.length, 2, "variant without USA stock skipped");
  assert.deepEqual(product.productVariants.map((v: any) => [Number(v.priceAdjustment), v.stock]), [[0, 25], [3.5, 12]]);
  // Images: downloaded, stored locally, served from our own URLs.
  assert.equal(imageRequests - before, 5, "3 gallery + 2 variant images");
  assert.ok(product.images.length === 5 && product.images.every((src: string) => src.startsWith(`/api/products/${product.id}/media/`)));
  assert.equal(await db.productMedia.count({ where: { productId: product.id } }), 5);
  // Nothing customer-facing mentions CJ.
  const customerFacing = JSON.stringify({ name: product.name, description: product.description, image: product.image, images: product.images, brand: product.brand, sku: product.sku, variants: product.variants, variantSkus: product.productVariants.map((v: any) => [v.sku, v.attributes]) });
  assert.deepEqual(findCjTraces(customerFacing, [PHONE_CASE_PID, "CJSJ1234567", "V-CASE-BLACK-S", "V-CASE-CLEAR-M"]), []);
  assert.doesNotMatch(customerFacing, /cjdropshipping|aliyuncs|alicdn/i);
  // Admin-only CJ data.
  const link = product.cjLink;
  assert.equal(link.cjPid, PHONE_CASE_PID);
  assert.equal(link.cjProductSku, "CJSJ1234567");
  assert.equal(link.source, "CJ_DROPSHIPPING");
  assert.equal(Number(link.cjProductCost), 20);
  assert.equal(Number(link.estShippingCost), 5);
  assert.equal(link.usStockTotal, 37);
  assert.deepEqual(link.variants.map((v: any) => v.cjVid).sort(), ["V-CASE-BLACK-S", "V-CASE-CLEAR-M"]);
  assert.ok(logs.some((entry) => entry.kind === "IMPORT" && entry.level === "INFO"));
});

test("duplicates: same product, reused variant id and China-only are all refused", opts, async () => {
  await assert.rejects(importCjProduct(deps(), { pid: PHONE_CASE_PID }), (error: unknown) => error instanceof CjImportError && error.code === "ALREADY_IMPORTED");
  await assert.rejects(importCjProduct(deps(), { pid: CLASH_PID }), (error: unknown) => error instanceof CjImportError && error.code === "DUPLICATE_VARIANT");
  await assert.rejects(importCjProduct(deps(), { pid: CHINA_ONLY_PID }), (error: unknown) => error instanceof CjImportError && error.code === "NOT_ELIGIBLE");
  await assert.rejects(importCjProduct(deps(), { pid: "NOPE-404" }));
  assert.equal(await db.cjProductLink.count(), 1);
  assert.ok(logs.filter((entry) => entry.kind === "IMPORT" && entry.level !== "INFO").length >= 4, "failed imports are logged");
});

test("bulk import: concurrent requests for the same product create exactly one", opts, async () => {
  const settled = await Promise.allSettled([importCjProduct(deps(), { pid: SPATULA_PID, draft: true }), importCjProduct(deps(), { pid: SPATULA_PID, draft: true })]);
  assert.equal(settled.filter((s) => s.status === "fulfilled").length, 1);
  assert.equal(await db.cjProductLink.count({ where: { cjPid: SPATULA_PID } }), 1);
  const product = await db.product.findFirst({ where: { cjLink: { cjPid: SPATULA_PID } }, include: { category: true } });
  assert.equal(product.status, "DRAFT");
  assert.equal(product.category.name, "Home & Kitchen");
  assert.equal(Number(product.price), 13.3, "($4.50 + $5) × 1.40");
  assert.equal(await db.product.count({ where: { vendor: { name: OFFICIAL_STORE_NAME } } }), 2);
  assert.equal(await db.vendor.count({ where: { name: OFFICIAL_STORE_NAME } }), 1);
});

test("sync stock / price / details, price lock and removed products", opts, async () => {
  const phone = await db.product.findFirst({ where: { cjLink: { cjPid: PHONE_CASE_PID } } });
  // Stock: CJ USA stock changes.
  catalog[PHONE_CASE_PID].inventory.variantInventories[0].inventory[0].totalInventory = 0;
  catalog[PHONE_CASE_PID].inventory.variantInventories[1].inventory[0].totalInventory = 4;
  let run = await syncCjProducts(deps(), { scope: "stock", productIds: [phone.id] });
  assert.ok(run.results.every((r: any) => r.ok));
  let fresh = await db.product.findUnique({ where: { id: phone.id }, include: { productVariants: { orderBy: { sku: "asc" } }, cjLink: true } });
  assert.equal(fresh.stock, 4);
  assert.deepEqual(fresh.productVariants.map((v: any) => v.stock), [0, 4]);
  assert.ok(fresh.cjLink.lastSyncedAt);
  // Price: Black-S cost rises $20 → $25, so Clear-M ($22.50) is now cheapest: base ($22.50 + $5) × 1.4 = $38.50; Black-S = $42.
  catalog[PHONE_CASE_PID].detail.variants[0].variantSellPrice = 25;
  await syncCjProducts(deps(), { scope: "price", productIds: [phone.id] });
  fresh = await db.product.findUnique({ where: { id: phone.id }, include: { cjLink: true, productVariants: { orderBy: { sku: "asc" } } } });
  assert.equal(Number(fresh.price), 38.5);
  assert.equal(Number(fresh.cjLink.cjProductCost), 22.5);
  assert.deepEqual(fresh.productVariants.map((v: any) => Number(v.priceAdjustment)), [3.5, 0], "Black-S sells at $42");
  // Admin price override is kept by price sync until reset.
  await setCjProductPrice(db, phone.id, { price: 39.99 });
  await syncCjProducts(deps(), { scope: "price", productIds: [phone.id] });
  assert.equal(Number((await db.product.findUnique({ where: { id: phone.id } })).price), 39.99);
  await setCjProductPrice(db, phone.id, { reset: true });
  assert.equal(Number((await db.product.findUnique({ where: { id: phone.id } })).price), 38.5);
  // Details: new title is cleaned again.
  catalog[PHONE_CASE_PID].detail.productNameEn = "CJ Wholesale Ultra Clear Phone Case";
  await syncCjProducts(deps(), { scope: "details", productIds: [phone.id] });
  fresh = await db.product.findUnique({ where: { id: phone.id } });
  assert.equal(fresh.name, "Ultra Clear Phone Case");
  assert.deepEqual(findCjTraces(`${fresh.name}\n${fresh.description}`), []);
  // Removed on CJ → hidden from customers.
  catalog[SPATULA_PID].removed = true;
  run = await syncCjProducts(deps(), { scope: "stock" });
  const spatulaProduct = await db.product.findFirst({ where: { cjLink: { cjPid: SPATULA_PID } }, include: { cjLink: true } });
  assert.equal(spatulaProduct.status, "HIDDEN");
  assert.equal(spatulaProduct.cjLink.syncStatus, "REMOVED_ON_CJ");
  assert.ok(logs.some((entry) => entry.kind === "INVENTORY_SYNC") && logs.some((entry) => entry.kind === "PRODUCT_SYNC"));
});
