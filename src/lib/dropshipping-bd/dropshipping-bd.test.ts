/** Dropshipping.com.bd unit tests: mocked supplier responses only, no network, no database. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDsbdCall, DsbdApiError, dsbdCredentialStatus, redactSecrets } from "@/lib/dropshipping-bd/client";
import { fetchAvailability, fetchProductPage, normalizeAvailability, normalizeCities, normalizeProduct } from "@/lib/dropshipping-bd/catalog";
import { createMemoryLimiter, DsbdBusyError, waitBeforeNextCall } from "@/lib/dropshipping-bd/limiter";
import { dsbdDefaultPrice, dsbdMinimumPrice, dsbdPriceProblem } from "@/lib/dropshipping-bd/pricing";
import { cleanDsbdDescription, cleanDsbdTitle } from "@/lib/dropshipping-bd/sanitize";
import { matchDsbdCategory } from "@/lib/dropshipping-bd/categories";
import { planProductUpdate } from "@/lib/dropshipping-bd/sync";
import { buildDsbdOrderBody, dsbdLocalPhone, guessDsbdCity, mapDsbdStatus } from "@/lib/dropshipping-bd/orders";
import { dsbdImportProblems } from "@/lib/dropshipping-bd/import";
import { profitPreview } from "@/app/admin/catalog/AdminCatalog";

const ENV = { DROPSHIPPING_BD_API_KEY: "test-api-key-123456", DROPSHIPPING_BD_SECRET_KEY: "test-secret-key-654321", DROPSHIPPING_BD_RESELLER_ID: "1001" };
type Seen = { url: string; method: string; headers: Record<string, string>; body: string | undefined };

function mockFetch(handler: (url: URL, init: RequestInit) => { status?: number; json: unknown } | Error) {
  const seen: Seen[] = [];
  const impl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    seen.push({ url: url.toString(), method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: init.body as string | undefined });
    const result = handler(url, init);
    if (result instanceof Error) throw result;
    return new Response(JSON.stringify(result.json), { status: result.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { impl, seen };
}

const PRODUCT = {
  id: 9001, name: "Mohasagor Ladies Bag 01712345678", product_code: 4321, category: "Bags", thumbnail_img: "https://cdn.example.com/a.jpg", slug: "ladies-bag",
  price: "1,250", sale_price: 800, details: "<p>Nice bag <script>x()</script> visit https://mohasagor.com</p>", available: true, in_stock: true, stock_status: "in_stock",
  video_url: null, updated_at: "2026-11-14 20:53:20", image_version: "3",
  product_variants: [{ id: 1, product_id: 9001, variant_id: 77, attribute: "Color", variant: "Black" }, { id: 2, product_id: 9001, variant_id: 78, attribute: "Color", variant: "Red" }],
  product_images: [{ id: 5, product_id: 9001, product_image: "https://cdn.example.com/b.jpg" }, { id: 6, product_id: 9001, product_image: "http://insecure.example.com/c.jpg" }]
};

test("auth: api-key + secret-key headers on reads; order creation sends api-key only", async () => {
  const { impl, seen } = mockFetch(() => ({ json: { status: true, data: [] } }));
  const call = createDsbdCall({ env: ENV, fetchImpl: impl });
  await call("/api/reseller/cities");
  await call("/api/reseller/order/store", { method: "POST", body: { orders: [] }, withSecret: false });
  assert.equal(seen[0].url, "https://mohasagor.com/api/reseller/cities");
  assert.equal(seen[0].headers["api-key"], ENV.DROPSHIPPING_BD_API_KEY);
  assert.equal(seen[0].headers["secret-key"], ENV.DROPSHIPPING_BD_SECRET_KEY);
  assert.equal(seen[1].method, "POST");
  assert.equal(seen[1].headers["secret-key"], undefined);
  assert.equal(seen[1].headers["Content-Type"], "application/json");
  for (const entry of seen) assert.doesNotMatch(entry.url, /key/i, "credentials never in the URL");
});

test("invalid credentials: 401 → auth error, 403 → forbidden, 429 → rate_limit, secrets redacted", async () => {
  const cases: Array<[number, unknown, DsbdApiError["kind"]]> = [
    [401, { status: false, message: "Invalid api-key or secret-key." }, "auth"],
    [403, { status: false, message: "reseller_id does not match the API key." }, "forbidden"],
    [429, { message: "Too Many Attempts." }, "rate_limit"],
    [500, { message: `boom ${ENV.DROPSHIPPING_BD_SECRET_KEY}` }, "server"]
  ];
  for (const [status, json, kind] of cases) {
    const call = createDsbdCall({ env: ENV, fetchImpl: mockFetch(() => ({ status, json })).impl });
    await assert.rejects(call("/api/reseller/cities"), (error: unknown) => error instanceof DsbdApiError && error.kind === kind && !error.message.includes(ENV.DROPSHIPPING_BD_SECRET_KEY));
  }
  assert.equal(redactSecrets(`x ${ENV.DROPSHIPPING_BD_API_KEY} y`, ENV), "x [redacted] y");
  const missing = createDsbdCall({ env: {}, fetchImpl: mockFetch(() => ({ json: {} })).impl });
  await assert.rejects(missing("/api/reseller/cities"), (error: unknown) => error instanceof DsbdApiError && error.kind === "config");
  assert.deepEqual(dsbdCredentialStatus(ENV), { apiKey: true, secretKey: true, resellerId: true });
  assert.deepEqual(dsbdCredentialStatus({}), { apiKey: false, secretKey: false, resellerId: false });
});

test("200 with status:false (unpublished / not found) is a refusal, network errors are 'outcome unknown'", async () => {
  const refused = createDsbdCall({ env: ENV, fetchImpl: mockFetch(() => ({ json: { status: false, message: "Product '4321' is currently unpublish." } })).impl });
  await assert.rejects(refused("/api/reseller/order/store", { method: "POST", body: {}, withSecret: false }), (error: unknown) => error instanceof DsbdApiError && error.kind === "refused" && !error.outcomeUnknown);
  const down = createDsbdCall({ env: ENV, fetchImpl: mockFetch(() => new Error("socket hang up")).impl });
  await assert.rejects(down("/api/reseller/order/store", { method: "POST", body: {}, withSecret: false }), (error: unknown) => error instanceof DsbdApiError && error.outcomeUnknown);
});

test("rate limit: 4 calls per minute, then wait; orders are not counted", async () => {
  let now = 1_000_000;
  const limiter = createMemoryLimiter(() => now, 0);
  const { impl, seen } = mockFetch(() => ({ json: { status: true, data: [] } }));
  const call = createDsbdCall({ env: ENV, fetchImpl: impl, limiter });
  for (let index = 0; index < 4; index += 1) await call("/api/reseller/cities");
  await call("/api/reseller/order/store", { method: "POST", body: {}, withSecret: false });
  await assert.rejects(call("/api/reseller/cities"), DsbdBusyError);
  assert.equal(seen.length, 5);
  now += 61_000;
  await call("/api/reseller/cities");
  assert.equal(waitBeforeNextCall([new Date(0), new Date(1), new Date(2), new Date(3)], 10_000) > 0, true);
});

test("browsing: product page and availability are normalized; insecure image URLs dropped", async () => {
  const { impl, seen } = mockFetch((url) => url.pathname.endsWith("/availability")
    ? { json: { status: true, data: [{ product_code: 4321, available: true, in_stock: false, stock_status: "out_of_stock", status: "stock_out", your_price: 820, regular_price: 1300, suggested_price: 1200 }], not_found: [999] } }
    : { json: { status: 200, current_page: 1, last_page: 3, per_page: 50, total: 120, products: [PRODUCT, { name: "broken" }] } });
  const call = createDsbdCall({ env: ENV, fetchImpl: impl });
  const page = await fetchProductPage(call, { page: 1, updatedSince: new Date("2026-12-01T00:00:00Z") });
  assert.equal(page.products.length, 1);
  assert.equal(page.lastPage, 3);
  assert.match(seen[0].url, /page=1/); assert.match(seen[0].url, /updated_since=2026-12-01/);
  const product = page.products[0];
  assert.equal(product.productCode, 4321); assert.equal(product.cost, 800); assert.equal(product.suggestedPrice, 1250);
  assert.deepEqual(product.images, ["https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg"]);
  assert.deepEqual(product.variants, [{ variantId: 77, attribute: "Color", value: "Black" }, { variantId: 78, attribute: "Color", value: "Red" }]);
  assert.equal(product.supplierUpdatedAt?.toISOString(), "2026-11-14T14:53:20.000Z");
  const fresh = await fetchAvailability(call, [4321, 999, 4321]);
  assert.match(seen[1].url, /codes=4321%2C999$/);
  assert.equal(fresh.items[0].inStock, false); assert.equal(fresh.items[0].cost, 820); assert.deepEqual(fresh.notFound, [999]);
  assert.equal(normalizeProduct({ product_code: "x" }), null);
  assert.equal(normalizeAvailability({}), null);
});

test("availability batches 100 codes per call", async () => {
  const { impl, seen } = mockFetch(() => ({ json: { status: true, data: [], not_found: [] } }));
  await fetchAvailability(createDsbdCall({ env: ENV, fetchImpl: impl }), Array.from({ length: 250 }, (_, index) => index + 1));
  assert.equal(seen.length, 3);
});

test("cities: bare list or wrapped in data", () => {
  const city = { city_id: 1, name: "Dhaka", delivery_charge: 60, sub_cities: [{ sub_city_id: 10, name: "Dhanmondi" }] };
  assert.equal(normalizeCities([city])[0].subCities[0].subCityId, 10);
  assert.equal(normalizeCities({ data: [city] })[0].deliveryCharge, 60);
  assert.deepEqual(normalizeCities(null), []);
});

test("pricing: minimum cost + 10%, suggested price when allowed, markup otherwise; ৳ validation", () => {
  assert.equal(dsbdMinimumPrice(800), 880);
  assert.equal(dsbdMinimumPrice(333), 367);
  assert.equal(dsbdDefaultPrice(800, 1250, 25), 1250);
  assert.equal(dsbdDefaultPrice(800, 850, 25), 1000);
  assert.equal(dsbdDefaultPrice(800, null, 5), 880);
  assert.equal(dsbdPriceProblem(900, 800), null);
  assert.match(String(dsbdPriceProblem(870, 800)), /৳880/);
  assert.match(String(dsbdPriceProblem(9.5, 800)), /whole Taka/);
});

test("sanitize: supplier name, links, phone numbers and scripts removed", () => {
  assert.equal(cleanDsbdTitle(PRODUCT.name), "Ladies Bag");
  const html = cleanDsbdDescription(PRODUCT.details, "Ladies Bag");
  assert.doesNotMatch(html, /script|mohasagor|https?:/i);
  assert.match(html, /<p>Nice bag/);
  assert.equal(cleanDsbdDescription("<b>a</b><img src=x onerror=alert(1)>", "t"), "<p>a</p>");
});

test("category: exact name, keyword rule, else nothing (Miscellaneous)", () => {
  const categories = [{ id: "c1", name: "Bags", slug: "bags" }, { id: "c2", name: "Fashion", slug: "fashion" }];
  assert.equal(matchDsbdCategory(["bags"], categories), "c1");
  assert.equal(matchDsbdCategory(["zzzz unknown"], categories), null);
});

test("import checks: unavailable, out of stock, no price, no images", () => {
  const product = normalizeProduct(PRODUCT)!;
  assert.deepEqual(dsbdImportProblems(product), []);
  assert.deepEqual(dsbdImportProblems(product, { productCode: 4321, name: null, available: true, inStock: false, status: "stock_out", cost: 820, regularPrice: null, suggestedPrice: null, supplierUpdatedAt: null }), ["out of stock"]);
  assert.deepEqual(dsbdImportProblems({ ...product, images: [], cost: 0, available: false }), ["not available from the supplier", "no valid price", "no images"]);
});

test("stock sync: locked admin price is never overwritten; auto price follows cost; hide and restore", () => {
  const settings = { markupPercent: 25, inStockQuantity: 20 };
  const state = { productCode: 1, available: true, inStock: true, cost: 900, suggestedPrice: 1300 };
  const locked = planProductUpdate({ priceLocked: true, hiddenBySync: false, costPrice: 800, suggestedPrice: 1250 }, { price: 1100, status: "ACTIVE", stock: 20 }, state, settings);
  assert.equal("price" in locked.product, false);
  assert.equal(locked.link.costPrice, 900);
  const tooLow = planProductUpdate({ priceLocked: true, hiddenBySync: false, costPrice: 800, suggestedPrice: null }, { price: 950, status: "ACTIVE", stock: 20 }, state, settings);
  assert.equal(tooLow.link.syncStatus, "PRICE_BELOW_MINIMUM"); assert.equal("price" in tooLow.product, false);
  const auto = planProductUpdate({ priceLocked: false, hiddenBySync: false, costPrice: 800, suggestedPrice: 1250 }, { price: 1250, status: "ACTIVE", stock: 20 }, state, settings);
  assert.equal((auto.product as { price?: number }).price, 1300);
  const out = planProductUpdate({ priceLocked: false, hiddenBySync: false, costPrice: 800, suggestedPrice: 1250 }, { price: 1250, status: "ACTIVE", stock: 20 }, { ...state, cost: 800, suggestedPrice: 1250, inStock: false }, settings);
  assert.equal(out.product.stock, 0); assert.equal(out.link.syncStatus, "OUT_OF_STOCK"); assert.equal("status" in out.product, false);
  const stopped = planProductUpdate({ priceLocked: false, hiddenBySync: false, costPrice: 800, suggestedPrice: 1250 }, { price: 1250, status: "ACTIVE", stock: 20 }, { ...state, available: false }, settings);
  assert.equal(stopped.product.status, "HIDDEN"); assert.equal(stopped.link.hiddenBySync, true);
  const back = planProductUpdate({ priceLocked: false, hiddenBySync: true, costPrice: 800, suggestedPrice: 1250 }, { price: 1300, status: "HIDDEN", stock: 0 }, state, settings);
  assert.equal(back.product.status, "ACTIVE"); assert.equal(back.link.hiddenBySync, false); assert.equal(back.product.stock, 20);
  const draft = planProductUpdate({ priceLocked: false, hiddenBySync: false, costPrice: 800, suggestedPrice: 1250 }, { price: 1300, status: "DRAFT", stock: 20 }, { ...state, available: false }, settings);
  assert.equal("status" in draft.product, false, "a Sub-Admin draft is never published or hidden by the sync");
  const missing = planProductUpdate({ priceLocked: false, hiddenBySync: false, costPrice: 800, suggestedPrice: 1250 }, { price: 1300, status: "ACTIVE", stock: 20 }, null, settings);
  assert.equal(missing.product.status, "HIDDEN"); assert.equal(missing.link.syncStatus, "NOT_FOUND");
});

const CITIES = [{ cityId: 1, name: "Dhaka", deliveryCharge: 60, subCities: [{ subCityId: 10, name: "Dhanmondi" }, { subCityId: 11, name: "Mirpur" }] }, { cityId: 2, name: "Chattogram", deliveryCharge: 120, subCities: [{ subCityId: 20, name: "Chattogram Sadar" }] }];
const link = (code: number, cost: number, variants: Array<{ supplierVariantId: number; productVariantId: string }> = []) => ({ productCode: code, costPrice: cost, variants: variants.map((variant, index) => ({ id: `v${index}`, linkId: "l", attribute: "Color", value: "x", ...variant })) });
function order(overrides: Record<string, unknown> = {}) {
  return {
    id: "o1", orderNumber: "GB-1001", paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: "PROCESSING", recipientName: "Rahim", phone: "+8801711000000",
    addressLine: "House 1", addressLine2: "Road 2", city: "Dhanmondi", district: "Dhaka", state: "Dhaka", shipping: 60, discount: 50, total: 2510, dropshippingBdOrder: null,
    items: [
      { productVariantId: "pv1", quantity: 2, unitPrice: 1000, vendorId: "vend", product: { name: "Bag", dropshippingBdLink: link(4321, 800, [{ supplierVariantId: 77, productVariantId: "pv1" }]) } },
      { productVariantId: null, quantity: 1, unitPrice: 500, vendorId: "vend", product: { name: "Belt", dropshippingBdLink: link(55, 400) } }
    ],
    ...overrides
  } as never;
}

test("order: body matches the documentation (total = items + shipping − discount, COD paid 0, variant_id)", () => {
  const built = buildDsbdOrderBody(order(), { cityId: 1, subCityId: 10, cities: CITIES, resellerId: 1001, env: {} });
  assert.ok("body" in built);
  const payload = (built as unknown as { body: { orders: Array<Record<string, unknown>> } }).body.orders[0];
  assert.equal(payload.reseller_id, 1001); assert.equal(payload.invoice_no, "GB-1001"); assert.equal(payload.customer_phone, "01711000000");
  assert.equal(payload.total, 2000 + 500 + 60 - 50); assert.equal(payload.paid, 0); assert.equal(payload.regular_shipping_cost, 60); assert.equal(payload.is_exchanged, 0);
  assert.deepEqual(payload.order_items, [{ product_code: 4321, quantity: 2, price: 1000, variant_id: 77 }, { product_code: 55, quantity: 1, price: 500 }]);
  const paid = buildDsbdOrderBody(order({ paymentMethod: "BKASH", paymentStatus: "PAID" }), { cityId: 1, subCityId: 10, cities: CITIES, resellerId: 1001, env: {} }) as unknown as { body: { orders: Array<{ paid: number; total: number }> } };
  assert.equal(paid.body.orders[0].paid, paid.body.orders[0].total);
});

test("order: refused before sending for price below minimum, mixed sellers, bad phone, wrong area", () => {
  const problem = (value: unknown) => (value as { problem?: string }).problem ?? "";
  assert.match(problem(buildDsbdOrderBody(order({ items: [{ productVariantId: null, quantity: 1, unitPrice: 420, vendorId: "v", product: { name: "Belt", dropshippingBdLink: link(55, 400) } }] }), { cityId: 1, subCityId: 10, cities: CITIES, resellerId: 1, env: {} })), /at least ৳440/);
  assert.match(problem(buildDsbdOrderBody(order({ items: [{ productVariantId: null, quantity: 1, unitPrice: 500, vendorId: "v", product: { name: "Own", dropshippingBdLink: null } }] }), { cityId: 1, subCityId: 10, cities: CITIES, resellerId: 1, env: {} })), /Every item/);
  assert.match(problem(buildDsbdOrderBody(order({ phone: "12345" }), { cityId: 1, subCityId: 10, cities: CITIES, resellerId: 1, env: {} })), /11-digit/);
  assert.match(problem(buildDsbdOrderBody(order(), { cityId: 1, subCityId: 20, cities: CITIES, resellerId: 1, env: {} })), /area/);
  assert.match(problem(buildDsbdOrderBody(order({ status: "CANCELLED" }), { cityId: 1, subCityId: 10, cities: CITIES, resellerId: 1, env: {} })), /cancelled/);
});

test("order helpers: phone, city guess, status codes", () => {
  assert.equal(dsbdLocalPhone("+880 1711-000000"), "01711000000");
  assert.equal(dsbdLocalPhone("01211000000"), null);
  assert.deepEqual(guessDsbdCity(CITIES, { district: "Dhaka District", city: "Mirpur" }), { cityId: 1, subCityId: 11 });
  assert.deepEqual(guessDsbdCity(CITIES, { district: "Chattogram" }), { cityId: 2, subCityId: 20 });
  assert.deepEqual(guessDsbdCity(CITIES, { district: "Nowhere" }), { cityId: null, subCityId: null });
  assert.deepEqual([1, 2, 3, 8, 4, 5, 6, 7, 9, 99].map((code) => mapDsbdStatus(code)), ["SENT", "SENT", "SENT", "PACKAGING", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED", "RETURNED", null]);
  assert.equal(mapDsbdStatus(2, "price below minimum"), "PENDING_REVIEW");
});

test("profit: supplier cost ৳1,470, selling ৳1,950 → profit ৳480, margin 24.6% (product 10134)", () => {
  assert.deepEqual(profitPreview(1950, 1470), { customerPrice: 1950, profit: 480, margin: 24.6 });
  assert.equal(dsbdMinimumPrice(1470), 1617);
  assert.equal(dsbdPriceProblem(1950, 1470), null);
});
