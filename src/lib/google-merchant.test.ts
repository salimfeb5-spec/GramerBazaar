import assert from "node:assert/strict";
import test from "node:test";
import { MARKET_COUNTRY } from "./market";
import {
  csvColumns,
  defaultMerchantSettings,
  evaluateProduct,
  feedHealth,
  isValidGtin,
  itemToCsv,
  itemToJson,
  itemToXml,
  merchantSettingsSchema,
  parseMerchantSettings,
  suggestGoogleCategory,
  type MerchantContext,
  type MerchantProductRow
} from "@/lib/google-merchant";
import { runMerchantRefresh, streamMerchantFeed, type BatchFetcher, type MerchantStore } from "@/lib/google-merchant-feed";
import { emptyMerchantStatus, type MerchantStatus } from "@/lib/google-merchant";

const context: MerchantContext = {
  baseUrl: "https://gramerbazaar.com",
  settings: { ...defaultMerchantSettings, categoryMap: { cat: "Apparel & Accessories > Clothing" } }
};

function row(overrides: Partial<MerchantProductRow> = {}): MerchantProductRow {
  return {
    id: "p1", name: "Red Cotton Kurta", slug: "red-cotton-kurta", description: "A soft handmade cotton kurta for everyday wear.",
    price: "40.00", compareAt: null, currency: "USD", image: "https://cdn.example.com/a.jpg", images: ["https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg"],
    stock: 5, status: "ACTIVE", isActive: true, isApproved: true, approvalStatus: "APPROVED", rejectionReason: null, adultContentMatches: [],
    brand: "Desi Threads", gender: "female", ageGroup: "adult", sku: "KURTA-1", barcode: "036000291452", shippingWeight: "350", shippingIncluded: true,
    category: { id: "cat", name: "Clothing", slug: "clothing" }, vendor: { name: "Shop One", slug: "shop-one", isApproved: true },
    media: [], productVariants: [], ...overrides
  };
}

const codes = (issues: Array<{ code: string }>) => issues.map((issue) => issue.code).sort();

test("a complete product exports every required Google field", () => {
  const result = evaluateProduct(row(), context);
  assert.equal(result.status, "EXPORTED");
  assert.deepEqual(codes(result.issues), []);
  const [item] = result.items;
  assert.equal(item.id, "p1");
  assert.equal(item.price, "40.00 USD");
  assert.equal(item.availability, "in_stock");
  assert.equal(item.condition, "new");
  assert.equal(item.brand, "Desi Threads");
  assert.equal(item.gtin, "036000291452");
  assert.equal(item.mpn, "KURTA-1");
  assert.equal(item.link, "https://gramerbazaar.com/products/red-cotton-kurta");
  assert.equal(item.image_link, "https://cdn.example.com/a.jpg");
  assert.deepEqual(item.additional_image_link, ["https://cdn.example.com/b.jpg"]);
  assert.equal(item.google_product_category, "Apparel & Accessories > Clothing");
  assert.equal(item.shipping_weight, "350 g");
  assert.equal(item.vendor_name, "Shop One");
  assert.equal(item.country, MARKET_COUNTRY);
});

test("compare-at price becomes the list price with a sale price", () => {
  const [item] = evaluateProduct(row({ price: "30", compareAt: "45" }), context).items;
  assert.equal(item.price, "45.00 USD");
  assert.equal(item.sale_price, "30.00 USD");
  assert.equal(evaluateProduct(row({ price: "30", compareAt: "20" }), context).items[0].sale_price, undefined);
});

test("validation detects missing and invalid data as errors", () => {
  const bad = evaluateProduct(row({ image: "", images: [], description: " ", price: "0", name: "  ", stock: -1, category: { id: "cat", name: "", slug: "" } }), context);
  assert.equal(bad.status, "REJECTED");
  assert.deepEqual(codes(bad.issues).filter((code) => bad.issues.find((entry) => entry.code === code)?.severity === "error"), ["INVALID_AVAILABILITY", "INVALID_PRICE", "MISSING_CATEGORY", "MISSING_DESCRIPTION", "MISSING_IMAGE", "MISSING_TITLE"]);
  assert.deepEqual(bad.items, []);
  assert.ok(bad.issues.every((entry) => entry.recommendation.length > 0));
});

test("missing brand and unmapped category are warnings with fallbacks", () => {
  const result = evaluateProduct(row({ brand: null, category: { id: "other", name: "Snacks", slug: "snacks" } }), context);
  assert.equal(result.status, "EXPORTED");
  assert.deepEqual(codes(result.issues), ["MISSING_BRAND", "UNMAPPED_CATEGORY"]);
  assert.equal(result.items[0].brand, "Shop One");
  assert.equal(result.items[0].google_product_category, undefined);
  assert.equal(evaluateProduct(row({ brand: null, vendor: null }), context).items[0].brand, "GramerBazaar");
});

test("image validation rejects placeholders, local hosts and malformed URLs, and resolves relative paths", () => {
  for (const image of ["/assets/placeholder-product.svg", "http://localhost:3000/a.jpg", "ftp://x.com/a.jpg"]) {
    assert.equal(evaluateProduct(row({ image, images: [image] }), context).status, "REJECTED", image);
  }
  const relative = evaluateProduct(row({ image: "/uploads/a.jpg", images: ["/uploads/a.jpg"] }), context);
  assert.equal(relative.items[0].image_link, "https://gramerbazaar.com/uploads/a.jpg");
  const stored = evaluateProduct(row({ image: "data:image/png;base64,AAAA", images: ["data:image/png;base64,AAAA"], media: [{ id: "m9", type: "IMAGE", position: 0 }] }), context);
  assert.equal(stored.items[0].image_link, "https://gramerbazaar.com/api/products/p1/media/m9");
  const partial = evaluateProduct(row({ images: ["https://cdn.example.com/a.jpg", "http://localhost/x.jpg"] }), context);
  assert.equal(partial.status, "EXPORTED");
  assert.ok(codes(partial.issues).includes("INVALID_IMAGE"));
});

test("GTIN checksum validation", () => {
  assert.equal(isValidGtin("036000291452"), true);
  assert.equal(isValidGtin("4006381333931"), true);
  assert.equal(isValidGtin("036000291453"), false);
  assert.equal(isValidGtin("12345"), false);
  const invalid = evaluateProduct(row({ barcode: "123" }), context);
  assert.equal(invalid.items[0].gtin, undefined);
  assert.ok(codes(invalid.issues).includes("INVALID_GTIN"));
  assert.equal(evaluateProduct(row({ barcode: null, sku: null }), context).items[0].identifier_exists, "no");
});

test("moderation state decides pending versus rejected and nothing unapproved is exported", () => {
  assert.equal(evaluateProduct(row({ approvalStatus: "PENDING" }), context).status, "PENDING");
  assert.equal(evaluateProduct(row({ isApproved: false }), context).status, "PENDING");
  assert.equal(evaluateProduct(row({ status: "DRAFT" }), context).status, "PENDING");
  assert.equal(evaluateProduct(row({ isActive: false }), context).status, "PENDING");
  assert.equal(evaluateProduct(row({ vendor: { name: "V", slug: "v", isApproved: false } }), context).status, "PENDING");
  const rejected = evaluateProduct(row({ approvalStatus: "REJECTED", rejectionReason: "Blurry photos" }), context);
  assert.equal(rejected.status, "REJECTED");
  assert.match(rejected.issues[0].message, /Blurry photos/);
  assert.equal(evaluateProduct(row({ adultContentMatches: ["x"] }), context).status, "REJECTED");
});

test("variants export one item per size and colour with their own inventory", () => {
  const variants = [
    { id: "v1", size: "S", color: "Red", stock: 4 },
    { id: "v2", size: "L", color: "Red", stock: 2 },
    { id: "v3", size: "XL", color: "Red", stock: 0 },
    { id: "v4", size: "L", color: "Green", stock: 2 }
  ];
  const { items } = evaluateProduct(row({ productVariants: variants }), context);
  assert.equal(items.length, 4);
  assert.deepEqual(items.map((item) => item.id), ["v1", "v2", "v3", "v4"]);
  assert.ok(items.every((item) => item.id.length <= 50 && item.id !== item.item_group_id));
  assert.equal(evaluateProduct(row({ id: "c".repeat(25), productVariants: [{ id: "d".repeat(25), size: "M", color: "Blue", stock: 1 }] }), context).items[0].id.length, 25);
  assert.ok(items.every((item) => item.item_group_id === "p1"));
  assert.deepEqual(items.map((item) => `${item.size}/${item.color}/${item.availability}`), ["S/Red/in_stock", "L/Red/in_stock", "XL/Red/out_of_stock", "L/Green/in_stock"]);
});

test("inventory changes flip availability; sold products stay listed as out of stock", () => {
  assert.equal(evaluateProduct(row({ stock: 0 }), context).items[0].availability, "out_of_stock");
  assert.equal(evaluateProduct(row({ stock: 9, status: "SOLD" }), context).items[0].availability, "out_of_stock");
  assert.equal(evaluateProduct(row({ stock: 1 }), context).items[0].availability, "in_stock");
});

test("vendor products carry vendor name and free-shipping flag", () => {
  const free = evaluateProduct(row(), context).items[0];
  assert.equal(free.vendor_name, "Shop One");
  assert.equal(free.free_shipping_country, MARKET_COUNTRY);
  assert.equal(evaluateProduct(row({ shippingIncluded: false }), context).items[0].free_shipping_country, undefined);
});

test("category mapping helpers and settings validation", () => {
  assert.equal(suggestGoogleCategory("Women's Clothing"), "Apparel & Accessories > Clothing");
  assert.equal(suggestGoogleCategory("Spices & Groceries"), "Food, Beverages & Tobacco > Food Items");
  assert.equal(suggestGoogleCategory("Zzz"), null);
  const base = { ...defaultMerchantSettings, merchantId: "123456789" };
  assert.equal(merchantSettingsSchema.safeParse({ ...base, categoryMap: { a: "1604", b: "Home & Garden > Decor", c: "" } }).success, true);
  assert.equal(merchantSettingsSchema.safeParse({ ...base, categoryMap: { a: "<script>" } }).success, false);
  assert.equal(merchantSettingsSchema.safeParse({ ...base, merchantId: "abc" }).success, false);
  assert.equal(merchantSettingsSchema.safeParse({ ...base, extra: true }).success, false);
  assert.deepEqual(parseMerchantSettings("not json"), defaultMerchantSettings);
});

async function readAll(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let text = "";
  let chunks = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    chunks++;
  }
  return { text, chunks };
}

test("XML, JSON and CSV feeds are well formed and escape hostile text", async () => {
  const rows = [row({ id: "a", name: `Tom & Jerry <b>"Mug"</b> ${"x".repeat(10)}`, description: "Line one\nLine, two \u0001 with 'quotes' and \"double\"." }), row({ id: "b", slug: "b" })];
  const fetchBatch: BatchFetcher = async (cursor) => cursor ? [] : rows;
  const xml = (await readAll(streamMerchantFeed("xml", fetchBatch, context))).text;
  assert.ok(xml.startsWith('<?xml version="1.0"'));
  assert.ok(xml.includes("Tom &amp; Jerry &lt;b&gt;&quot;Mug&quot;&lt;/b&gt;"));
  assert.ok(!xml.includes("\u0001"));
  assert.equal((xml.match(/<item>/g) ?? []).length, 2);
  assert.ok(xml.trimEnd().endsWith("</channel></rss>"));

  const json = JSON.parse((await readAll(streamMerchantFeed("json", fetchBatch, context))).text) as { items: Array<{ id: string }> };
  assert.deepEqual(json.items.map((item) => item.id), ["a", "b"]);

  const csv = (await readAll(streamMerchantFeed("csv", fetchBatch, context))).text;
  const lines = csv.split("\n");
  assert.equal(lines[0], csvColumns.join(","));
  assert.ok(csv.includes('"Line one\nLine, two  with \'quotes\' and ""double"""') || csv.includes('"Line one\nLine, two '));
  const empty = JSON.parse((await readAll(streamMerchantFeed("json", async () => [], context))).text) as { items: unknown[] };
  assert.deepEqual(empty.items, []);
});

test("unexportable products are skipped in the feed", async () => {
  const rows = [row({ id: "ok" }), row({ id: "pending", approvalStatus: "PENDING" }), row({ id: "bad", image: "", images: [] })];
  const json = JSON.parse((await readAll(streamMerchantFeed("json", async (cursor) => cursor ? [] : rows, context))).text) as { items: Array<{ id: string }> };
  assert.deepEqual(json.items.map((item) => item.id), ["ok"]);
});

function generatedCatalog(count: number): BatchFetcher {
  return async (cursor, take) => {
    const start = cursor ? Number(cursor.slice(1)) + 1 : 0;
    const end = Math.min(count, start + take);
    return Array.from({ length: Math.max(0, end - start) }, (_, offset) => {
      const index = start + offset;
      return row({ id: `p${String(index).padStart(7, "0")}`, slug: `product-${index}`, name: `Product ${index}`, brand: index % 10 === 0 ? null : "Brand", image: index % 25 === 0 ? "" : "https://cdn.example.com/a.jpg", images: index % 25 === 0 ? [] : ["https://cdn.example.com/a.jpg"], approvalStatus: index % 17 === 0 ? "PENDING" : "APPROVED" });
    });
  };
}

test("bulk export streams a large catalog in bounded batches without duplicates or gaps", async () => {
  const total = 12_345;
  const batchSizes: number[] = [];
  const inner = generatedCatalog(total);
  const fetchBatch: BatchFetcher = async (cursor, take) => {
    const rows = await inner(cursor, take);
    batchSizes.push(rows.length);
    return rows;
  };
  const { text, chunks } = await readAll(streamMerchantFeed("json", fetchBatch, context));
  const ids = (JSON.parse(text) as { items: Array<{ id: string }> }).items.map((item) => item.id);
  const expected = Array.from({ length: total }, (_, index) => index).filter((index) => index % 17 !== 0 && index % 25 !== 0).length;
  assert.equal(ids.length, expected);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(Math.max(...batchSizes) <= 500);
  assert.ok(chunks > 20);
});

function memoryStore(): MerchantStore & { saved: MerchantStatus[] } {
  let state: MerchantStatus = emptyMerchantStatus;
  const saved: MerchantStatus[] = [];
  return {
    saved,
    async load() { return structuredClone(state); },
    async save(next) { state = structuredClone(next); saved.push(state); }
  };
}

test("refresh produces report totals and issue breakdown", async () => {
  const store = memoryStore();
  const result = await runMerchantRefresh({ fetchBatch: generatedCatalog(1000), store, context, batchSize: 100 });
  assert.equal(result.status, "completed");
  const summary = result.summary!;
  assert.equal(summary.total, 1000);
  assert.equal(summary.exported + summary.pending + summary.rejected, 1000);
  assert.ok(summary.pending > 0 && summary.rejected > 0 && summary.exported > 0);
  assert.equal(summary.byIssue.MISSING_IMAGE.count, summary.rejected);
  assert.ok(summary.byIssue.MISSING_BRAND.count > 0);
  assert.ok(summary.errorCount >= summary.rejected);
  assert.ok(summary.samples.length <= 100);
  assert.equal(feedHealth(context.settings, summary), "NEEDS_ATTENTION");
  assert.equal(feedHealth(context.settings, { ...summary, rejected: 500 }), "UNHEALTHY");
  assert.equal(feedHealth({ ...context.settings, feedEnabled: false }, summary), "DISABLED");
  assert.equal(feedHealth(context.settings, null), "NOT_CHECKED");
  assert.equal((await store.load()).run, null);
});

test("a refresh that runs out of time resumes from its cursor and matches a single pass", async () => {
  const fetchBatch = generatedCatalog(2500);
  const single = await runMerchantRefresh({ fetchBatch, store: memoryStore(), context, batchSize: 100 });
  const store = memoryStore();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 0, 1) + (tick++) * 1000);
  const first = await runMerchantRefresh({ fetchBatch, store, context, batchSize: 100, budgetMs: 5000, now });
  assert.equal(first.status, "partial");
  assert.ok((await store.load()).run!.cursor);
  let last = first;
  for (let attempts = 0; last.status === "partial" && attempts < 50; attempts++) {
    last = await runMerchantRefresh({ fetchBatch, store, context, batchSize: 100, budgetMs: 5000, now });
  }
  assert.equal(last.status, "completed");
  const { completedAt: _a, ...resumed } = last.summary!;
  const { completedAt: _b, ...whole } = single.summary!;
  void _a; void _b;
  assert.deepEqual(resumed, whole);
});

test("a refresh already holding a lease is not duplicated", async () => {
  const store = memoryStore();
  const now = () => new Date("2026-01-01T00:00:00Z");
  await store.save({ ...emptyMerchantStatus, run: { startedAt: now().toISOString(), cursor: null, leaseUntil: "2026-01-01T00:10:00Z", total: 0, exported: 0, pending: 0, rejected: 0, missingData: 0, warningCount: 0, errorCount: 0, byIssue: {}, samples: [] } });
  const result = await runMerchantRefresh({ fetchBatch: generatedCatalog(10), store, context, now });
  assert.equal(result.status, "busy");
});

test("price and inventory edits show up in the next feed generation", async () => {
  const live = row({ id: "live", price: "20", stock: 3 });
  const fetchBatch: BatchFetcher = async (cursor) => cursor ? [] : [live];
  const before = JSON.parse((await readAll(streamMerchantFeed("json", fetchBatch, context))).text) as { items: Array<{ price: string; availability: string }> };
  live.price = "25.50";
  live.stock = 0;
  const after = JSON.parse((await readAll(streamMerchantFeed("json", fetchBatch, context))).text) as { items: Array<{ price: string; availability: string }> };
  assert.equal(before.items[0].price, "20.00 USD");
  assert.equal(after.items[0].price, "25.50 USD");
  assert.equal(after.items[0].availability, "out_of_stock");
});

test("apparel products carry gender and age_group into every feed format", () => {
  const result = evaluateProduct(row(), context);
  assert.deepEqual(codes(result.issues), []);
  const [item] = result.items;
  assert.equal(item.gender, "female");
  assert.equal(item.age_group, "adult");
  assert.match(itemToXml(item), /<g:gender>female<\/g:gender><g:age_group>adult<\/g:age_group>/);
  assert.equal(JSON.parse(itemToJson(item)).age_group, "adult");
  const header = csvColumns as readonly string[];
  const cells = itemToCsv(item).trim().split(",");
  assert.equal(cells.length >= header.length, true);
  assert.ok(header.includes("gender") && header.includes("age_group"));
});

test("apparel products missing gender or age group are warned and omit the attributes", () => {
  const result = evaluateProduct(row({ gender: null, ageGroup: null }), context);
  assert.equal(result.status, "EXPORTED");
  assert.deepEqual(codes(result.issues), ["MISSING_AGE_GROUP", "MISSING_GENDER"]);
  assert.equal(result.items[0].gender, undefined);
  assert.equal(result.items[0].age_group, undefined);
  assert.doesNotMatch(itemToXml(result.items[0]), /g:gender|g:age_group/);
});

test("category defaults fill gaps but never override the product value", () => {
  const withDefaults: MerchantContext = { ...context, settings: { ...context.settings, apparelDefaults: { cat: { gender: "unisex", ageGroup: "kids" } } } };
  const filled = evaluateProduct(row({ gender: null, ageGroup: null }), withDefaults);
  assert.deepEqual(codes(filled.issues), []);
  assert.equal(filled.items[0].gender, "unisex");
  assert.equal(filled.items[0].age_group, "kids");
  const own = evaluateProduct(row({ gender: "male", ageGroup: null }), withDefaults);
  assert.equal(own.items[0].gender, "male");
  assert.equal(own.items[0].age_group, "kids");
});

test("invalid stored values are ignored and non-apparel products are unaffected", () => {
  const bad = evaluateProduct(row({ gender: "boys", ageGroup: "teen" }), context);
  assert.deepEqual(codes(bad.issues), ["MISSING_AGE_GROUP", "MISSING_GENDER"]);
  const home: MerchantContext = { ...context, settings: { ...context.settings, categoryMap: { cat: "Home & Garden > Decor" } } };
  const plain = evaluateProduct(row({ gender: "male", ageGroup: "adult" }), home);
  assert.deepEqual(codes(plain.issues), []);
  assert.equal(plain.items[0].gender, undefined);
  const jewelry: MerchantContext = { ...context, settings: { ...context.settings, categoryMap: { cat: "Apparel & Accessories > Jewelry" } } };
  assert.deepEqual(codes(evaluateProduct(row({ gender: null, ageGroup: null }), jewelry).issues), []);
});
