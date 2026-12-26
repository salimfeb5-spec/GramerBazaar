import { test } from "node:test";
import assert from "node:assert/strict";
import { createRaCall, RaApiError, raRedact } from "@/lib/resellapi/client";
import { fieldReport, fetchProductPage, normalizeChange, normalizeProduct } from "@/lib/resellapi/catalog";
import { raDefaultPrice, raGross, raMinimumPrice, raPriceProblem } from "@/lib/resellapi/pricing";
import { planProductUpdate } from "@/lib/resellapi/sync";
import { raImportProblems } from "@/lib/resellapi/import";
import { createMemoryLimiter, waitBeforeNextCall } from "@/lib/resellapi/limiter";
import { cleanRaTitle } from "@/lib/resellapi/sanitize";

const KEY = "dsh_testkey0123456789abcdef";
const env = { RESELLAPI_API_KEY: KEY };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("client: key in X-API-Key header only (never the URL), GET only, HTTPS base", async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const call = createRaCall({ env, fetchImpl: (async (url: URL, init: RequestInit) => { seen = { url: String(url), init }; return json(200, { success: true, data: [] }); }) as unknown as typeof fetch });
  await call("/products", { query: { page: 2, search: "bag", limit: 10 } });
  assert.ok(seen);
  const s = seen as { url: string; init: RequestInit };
  assert.equal(s.url, "https://api.resellapi.com/api/v1/products?page=2&search=bag&limit=10");
  assert.doesNotMatch(s.url, /dsh_/);
  assert.equal(s.init.method, "GET");
  assert.equal((s.init.headers as Record<string, string>)["X-API-Key"], KEY);
  await assert.rejects(createRaCall({ env: { ...env, RESELLAPI_API_BASE: "http://evil.example" } })("/products"), (error: RaApiError) => error.kind === "config");
  await assert.rejects(createRaCall({ env: {} })("/products"), (error: RaApiError) => error.kind === "config" && /RESELLAPI_API_KEY/.test(error.message));
});

test("client: invalid key, expired subscription, not found, rate limit, outage — key never in messages", async () => {
  const make = (status: number, body: unknown) => createRaCall({ env, fetchImpl: (async () => json(status, body)) as unknown as typeof fetch });
  await assert.rejects(make(401, { success: false, message: `Invalid API key ${KEY}` })("/products"), (error: RaApiError) => error.kind === "auth" && !error.message.includes(KEY) && /RESELLAPI_API_KEY/.test(error.message));
  await assert.rejects(make(403, { success: false, error: "No active plan", code: "SUBSCRIPTION_EXPIRED" })("/products"), (error: RaApiError) => error.kind === "subscription" && /SUBSCRIPTION_EXPIRED/.test(error.message));
  await assert.rejects(make(401, { success: false, error: "Key revoked", code: "API_KEY_REVOKED" })("/products"), (error: RaApiError) => error.kind === "auth" && /API_KEY_REVOKED/.test(error.message));
  await assert.rejects(make(429, { success: false, error: "Daily limit reached", code: "QUOTA_EXCEEDED" })("/products"), (error: RaApiError) => error.kind === "rate_limit" && /daily request limit/.test(error.message));
  await assert.rejects(make(200, { success: false, message: "Your subscription has expired" })("/products"), (error: RaApiError) => error.kind === "subscription");
  await assert.rejects(make(404, { success: false, message: "Product not found" })("/products/x"), (error: RaApiError) => error.kind === "not_found");
  await assert.rejects(make(429, {})("/products"), (error: RaApiError) => error.kind === "rate_limit");
  await assert.rejects(make(503, {})("/products"), (error: RaApiError) => error.kind === "server");
  const network = createRaCall({ env, fetchImpl: (async () => { throw new Error(`socket closed for ${KEY}`); }) as unknown as typeof fetch });
  await assert.rejects(network("/products"), (error: RaApiError) => error.kind === "network" && !error.message.includes(KEY));
  assert.equal(raRedact(`x ${KEY} y dsh_abcdefghijkl`, env), "x [redacted] y dsh_[redacted]");
});

test("catalog: documented fields map without guessing; missing fields stay null", () => {
  const product = normalizeProduct({ id: 77, slug: "ladies-bag-1", name: "Ladies Bag", source: "dropshop", sku: "DS-77", dropshipper_price: 1470, suggested_price: "1,850", selling_price: 2200, regular_price: 2500, stock_status: "in_stock", image_url: "https://img.example.com/a.jpg", images: ["https://img.example.com/a.jpg", { url: "https://img.example.com/b.jpg" }, "http://insecure.example/c.jpg"], category: "Bags", updated_at: "2026-12-24T10:00:00Z" })!;
  assert.equal(product.cost, 1470);
  assert.equal(product.suggestedPrice, 1850);
  assert.equal(product.inStock, true);
  assert.equal(product.stock, null);
  assert.deepEqual(product.images, ["https://img.example.com/a.jpg", "https://img.example.com/b.jpg"]);
  assert.equal(product.category, "Bags");
  assert.equal(product.sourceSlug, "dropshop");
  assert.equal(product.source, "DropShop BD");
  assert.equal(product.sourceProductId, "DS-77");
  // selling_price / regular_price are the source's retail prices — never used as our cost or suggested price.
  const retailOnly = normalizeProduct({ slug: "r", name: "R", selling_price: 900, regular_price: 1000 })!;
  assert.equal(retailOnly.cost, null);
  assert.equal(retailOnly.suggestedPrice, null);
  assert.equal(normalizeProduct({ slug: "q", name: "Q", stock_qty: 4 })!.stock, 4);
  const bare = normalizeProduct({ slug: "x", name: "X" })!;
  assert.equal(bare.cost, null);
  assert.equal(bare.suggestedPrice, null);
  assert.equal(bare.inStock, null);
  assert.equal(normalizeProduct({ name: "no slug" }), null);
  const out = normalizeProduct({ slug: "y", name: "Y", stock_status: "out_of_stock", dropshipper_price: 100, images: ["https://i/x.jpg"] })!;
  assert.equal(out.inStock, false);
  assert.match(raImportProblems(out).join(), /out of stock/);
  assert.match(raImportProblems(bare).join(), /no dropshipper price in the API response/);
  const variant = normalizeProduct({ slug: "v", name: "V", dropshipper_price: 500, variants: [{ id: 9, attributes: { Size: "M" }, dropshipper_price: 550, stock_status: "in_stock" }, { name: "L", stock: 0 }] })!;
  assert.equal(variant.variants.length, 2);
  assert.deepEqual(variant.variants[0], { key: "9", label: "M", attributes: { Size: "M" }, cost: 550, suggestedPrice: null, inStock: true, stock: null });
  assert.equal(variant.variants[1].inStock, false);
  // Change feed: { slug, change_type, details, detected_at } — a trigger; prices are re-read from the detail.
  const price = normalizeChange({ slug: "a", change_type: "price", details: { old_price: 1470, new_price: 1500, diff: 30 }, detected_at: "2026-12-25T08:00:00Z" })!;
  assert.equal(price.cost, null);
  assert.equal(price.changedAt?.toISOString(), "2026-12-25T08:00:00.000Z");
  assert.equal(normalizeChange({ slug: "b", change_type: "stock", details: { old_status: "in_stock", new_status: "out_of_stock" } })!.inStock, false);
});

test("catalog: field report names what the key does not return (Field Permissions)", () => {
  // The key's current setting: dropshipper_price, suggested_price, profit, pricing, cps are off.
  const report = fieldReport([{ id: 1, name: "A", source: "dropshop", slug: "a", sku: "x", brand: "b", product_url: "https://x", regular_price: 1, selling_price: 1, stock_status: "in_stock", stock_qty: 2, image_url: "https://i/a.jpg", images: [], remote_images: [], category: "Bags", categories: [], extra_data: {}, badges: {}, discount: null, uploaded_at: "x", first_seen_at: "x", updated_at: "x" }]);
  assert.deepEqual(report.required.filter((entry) => !entry.present).map((entry) => entry.field), ["dropshipper_price"]);
  assert.deepEqual(report.useful.filter((entry) => !entry.present).map((entry) => entry.field), ["suggested_price"]);
});

test("catalog: browse/search/category/source filters go to the API as query params; pagination from meta", async () => {
  const urls: string[] = [];
  const call = createRaCall({ env, fetchImpl: (async (url: URL) => { urls.push(String(url)); return json(200, { success: true, data: [{ slug: "a", name: "A" }], meta: { total: 120, page: 1, limit: 100, total_pages: 2 } }); }) as unknown as typeof fetch });
  const page = await fetchProductPage(call, { page: 1, search: "shoe", category: "footwear", source: "easydrop" });
  assert.match(urls[0], /limit=100/); assert.match(urls[0], /search=shoe/); assert.match(urls[0], /category=footwear/); assert.match(urls[0], /source=easydrop/);
  assert.equal(page.total, 120); assert.equal(page.lastPage, 2); assert.equal(page.hasMore, true);
  const empty = await fetchProductPage(createRaCall({ env, fetchImpl: (async () => json(200, { success: true, data: [], message: "No products selected" })) as unknown as typeof fetch }), { page: 1 });
  assert.equal(empty.products.length, 0); assert.equal(empty.message, "No products selected");
});

test("pricing: cost, suggested and selling price stay separate; gross difference 1950 − 1470 = 480 (24.6%)", () => {
  assert.deepEqual(raGross(1950, 1470), { difference: 480, margin: 24.6 });
  assert.equal(raDefaultPrice(1470, 1850, 25), 1850);
  assert.equal(raDefaultPrice(1470, 1400, 25), 1838); // suggested below cost → markup
  assert.equal(raDefaultPrice(1470, null, 25), 1838);
  assert.equal(raMinimumPrice(1470), 1471);
  assert.match(raPriceProblem(1470, 1470)!, /above the supplier cost ৳1470/);
  assert.equal(raPriceProblem(1950, 1470), null);
  assert.match(raPriceProblem(19.5, 10)!, /whole Taka/);
});

test("sync: locked admin price kept, cost updated, unavailable hidden (not deleted), restored later", () => {
  const settings = { markupPercent: 25, inStockQuantity: 20 };
  const locked = planProductUpdate({ priceLocked: true, hiddenBySync: false, costPrice: 1470, suggestedPrice: 1850 }, { price: 1950, status: "ACTIVE", stock: 20 }, { found: true, cost: 1500, suggestedPrice: 1900, inStock: true, stock: 7, status: null }, settings);
  assert.equal("price" in locked.product, false);
  assert.equal(locked.link.costPrice, 1500);
  assert.equal(locked.product.stock, 7);
  assert.equal(locked.link.syncStatus, "OK");
  const auto = planProductUpdate({ priceLocked: false, hiddenBySync: false, costPrice: 1470, suggestedPrice: 1850 }, { price: 1850, status: "ACTIVE", stock: 20 }, { found: true, cost: 1500, suggestedPrice: 1900, inStock: true, stock: null, status: null }, settings);
  assert.equal((auto.product as { price?: number }).price, 1900);
  assert.equal(auto.product.stock, 20);
  const below = planProductUpdate({ priceLocked: true, hiddenBySync: false, costPrice: 1470, suggestedPrice: null }, { price: 1500, status: "ACTIVE", stock: 5 }, { found: true, cost: 1600, suggestedPrice: null, inStock: true, stock: null, status: null }, settings);
  assert.equal(below.link.syncStatus, "PRICE_BELOW_COST");
  assert.equal("price" in below.product, false);
  const gone = planProductUpdate({ priceLocked: false, hiddenBySync: false, costPrice: 1470, suggestedPrice: null }, { price: 1838, status: "ACTIVE", stock: 5 }, { found: false, cost: null, suggestedPrice: null, inStock: false, stock: 0, status: null }, settings);
  assert.deepEqual(gone.product, { stock: 0, status: "HIDDEN" });
  assert.equal(gone.link.syncStatus, "NOT_FOUND");
  const back = planProductUpdate({ priceLocked: false, hiddenBySync: true, costPrice: 1470, suggestedPrice: null }, { price: 1838, status: "HIDDEN", stock: 0 }, { found: true, cost: 1470, suggestedPrice: null, inStock: true, stock: null, status: "active" }, settings);
  assert.equal((back.product as { status?: string }).status, "ACTIVE");
  assert.equal(back.link.hiddenBySync, false);
  const out = planProductUpdate({ priceLocked: false, hiddenBySync: false, costPrice: 1470, suggestedPrice: null }, { price: 1838, status: "ACTIVE", stock: 5 }, { found: true, cost: null, suggestedPrice: null, inStock: false, stock: null, status: null }, settings);
  assert.equal(out.product.stock, 0); assert.equal(out.link.syncStatus, "OUT_OF_STOCK"); assert.equal(out.link.costPrice, 1470);
  for (const plan of [locked, auto, below, gone, back, out]) assert.equal("vendorId" in plan.product, false);
});

test("limiter: per-minute budget", async () => {
  const now = Date.now();
  assert.equal(waitBeforeNextCall([], now, 2), 0);
  assert.ok(waitBeforeNextCall([new Date(now - 1000), new Date(now - 500)], now, 2) > 0);
  const limiter = createMemoryLimiter(() => now, 0);
  for (let index = 0; index < 20; index += 1) await limiter.acquire("x");
  await assert.rejects(limiter.acquire("x"));
});

test("sanitize: supplier names removed from product titles", () => {
  assert.doesNotMatch(cleanRaTitle("ResellAPI Ladies Bag - DropShop BD"), /resell|dropshop/i);
});
