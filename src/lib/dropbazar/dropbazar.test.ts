import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { dropbazarPrices, sellingFactor, sellingPrice } from "@/lib/dropbazar/pricing";
import { normalisePage, normaliseProduct } from "@/lib/dropbazar/catalog";
import { matchPlace, normalisePlaces, placeKey } from "@/lib/dropbazar/locations";
import { verifyDropbazarSignature } from "@/lib/dropbazar/webhook";
import { cleanDropbazarTitle } from "@/lib/dropbazar/sanitize";
import { createDropbazarCall, DropbazarApiError } from "@/lib/dropbazar/client";

test("pricing: suggested price wins when above cost, else markup; never below cost + 1", () => {
  assert.equal(sellingFactor(500, 750, 25), 1.5);
  assert.equal(sellingFactor(500, 400, 25), 1.25);
  assert.equal(sellingPrice(500, 1.25), 625);
  assert.equal(sellingPrice(1, 1), 2);
  const prices = dropbazarPrices({ cost: 500, suggestedPrice: 750, variants: [{ id: 1, price: 500 }, { id: 2, price: 600 }] }, 25);
  assert.equal(prices.basePrice, 750);
  assert.equal(prices.variants.get(2)?.price, 900);
  assert.equal(prices.variants.get(2)?.adjustment, 150);
});

test("catalog: documented product shape and Laravel pagination normalise", () => {
  const product = normaliseProduct({ id: 7, title: "Panjabi", thumbnail: "https://cdn.example.com/a.jpg", price: 450, suggested_price: 650, stock: true, categories: [{ id: 3, name: "Men" }], variants: [{ id: 11, unit: "size", attribute: "38", price: 450, stock: true }] });
  assert.ok(product);
  assert.equal(product.cost, 450);
  assert.equal(product.suggestedPrice, 650);
  assert.equal(product.inStock, true);
  assert.equal(product.variants[0]?.attribute, "38");
  assert.ok(product.images.includes("https://cdn.example.com/a.jpg"));
  const page = normalisePage({ data: [{ id: 1, title: "x", price: 10 }], meta: { current_page: 2, last_page: 5, total: 90 } }, normaliseProduct);
  assert.equal(page.items.length, 1);
  assert.equal(page.lastPage, 5);
});

test("sanitize: supplier name, links and phone numbers are removed from titles", () => {
  const title = cleanDropbazarTitle("DropBazar Premium Panjabi 01712345678 www.dropbazarbd.com");
  assert.doesNotMatch(title, /dropbazar|0171|www/i);
  assert.match(title, /Premium Panjabi/);
});

test("locations: districts match spelling variants, thana falls back by containment", () => {
  const districts = normalisePlaces([{ id: 1, name: "Chattogram", bn_name: "চট্টগ্রাম" }, { id: 2, name: "Dhaka" }, { id: 3, name: "Cumilla" }]);
  assert.equal(matchPlace(districts, ["Chittagong"])?.id, 1);
  assert.equal(matchPlace(districts, ["Comilla District"])?.id, 3);
  assert.equal(matchPlace(districts, [null, "Dhaka"])?.id, 2);
  const thanas = normalisePlaces({ data: [{ id: 10, name: "Mirpur" }, { id: 11, name: "Dhanmondi" }] });
  assert.equal(matchPlace(thanas, ["House 4, Road 2, Dhanmondi"])?.id, 11);
  assert.equal(matchPlace(thanas, ["Unknown place"]), null);
  assert.equal(placeKey("Dhaka Sadar"), "dhaka");
});

test("webhook signature: valid, tampered, wrong secret and stale timestamps", () => {
  const secret = "whsec_test";
  const body = JSON.stringify({ event: "order.status_changed", data: { id: 1 } });
  const t = 1_800_000_000;
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  assert.equal(verifyDropbazarSignature(body, `t=${t},v1=${v1}`, secret, t + 10), true);
  assert.equal(verifyDropbazarSignature(body + " ", `t=${t},v1=${v1}`, secret, t + 10), false);
  assert.equal(verifyDropbazarSignature(body, `t=${t},v1=${v1}`, "other", t + 10), false);
  assert.equal(verifyDropbazarSignature(body, `t=${t},v1=${v1}`, secret, t + 3600), false);
  assert.equal(verifyDropbazarSignature(body, null, secret, t), false);
});

test("client: Bearer header, envelope unwrap and error mapping", async () => {
  const seen: Array<{ url: string; auth: string | null; key: string | null }> = [];
  const fake = (async (url: URL, init: RequestInit) => {
    const headers = new Headers(init.headers);
    seen.push({ url: String(url), auth: headers.get("authorization"), key: headers.get("idempotency-key") });
    if (String(url).includes("/fail")) return new Response(JSON.stringify({ success: false, message: "Validation failed", errors: { thana_id: ["Invalid thana."] } }), { status: 422 });
    return new Response(JSON.stringify({ success: true, data: { balance: 100 } }), { status: 200 });
  }) as unknown as typeof fetch;
  const call = createDropbazarCall({ token: "tok", baseUrl: "https://api.example.test/v1", fetchImpl: fake });
  assert.deepEqual(await call("/wallet"), { balance: 100 });
  await call("/orders", { method: "POST", body: {}, idempotencyKey: "k1" });
  assert.equal(seen[0]?.auth, "Bearer tok");
  assert.equal(seen[1]?.key, "k1");
  await assert.rejects(call("/fail"), (error: unknown) => error instanceof DropbazarApiError && error.status === 422 && /Invalid thana/.test(error.message));
});

test("catalog: wrapped detail payloads, relative image paths and list fallback", async () => {
  const { unwrapProduct, mergeProducts } = await import("@/lib/dropbazar/catalog");
  const detail = normaliseProduct(unwrapProduct({ product: { id: 9, title: "Shawl", price: "530", images: ["/storage/p/1.jpg", { url: "http://cdn.example.com/2.jpg" }] } }));
  assert.ok(detail);
  assert.deepEqual(detail.images, ["https://dropbazarbd.com/storage/p/1.jpg", "https://cdn.example.com/2.jpg"]);
  const listed = normaliseProduct({ id: 9, title: "Shawl", thumbnail: "https://cdn.example.com/t.jpg", price: 530, suggested_price: 900, stock: true });
  const merged = mergeProducts(normaliseProduct({ id: 9, title: "Shawl", price: 530 }), listed);
  assert.equal(merged?.inStock, true);
  assert.equal(merged?.suggestedPrice, 900);
  assert.deepEqual(merged?.images, ["https://cdn.example.com/t.jpg"]);
});

test("pricing: variants without their own price (0) use the product cost — no Infinity (#3612/#3618 case)", async () => {
  const { dropbazarPrices: prices } = await import("@/lib/dropbazar/pricing");
  const result = prices({ cost: 530, suggestedPrice: 900, variants: [{ id: 1, price: 0 }] }, 100);
  assert.equal(result.baseCost, 530);
  assert.equal(result.basePrice, 900);
  assert.equal(result.variants.get(1)?.price, 900);
  assert.equal(result.variants.get(1)?.adjustment, 0);
  const listed = normaliseProduct({ id: 3618, title: "Premium Ladies Winter Shawl", price: 530, suggested_price: 900, stock: true, thumbnail: "https://cdn.example.com/a.jpg", variants: [{ id: 5, unit: "size", attribute: "F", price: 0, stock: true }] });
  assert.equal(listed?.variants[0]?.price, 530);
  assert.throws(() => prices({ cost: 0, suggestedPrice: null, variants: [] }, 25));
});

test("categories: Bengali and English supplier categories map to GramerBazaar categories", async () => {
  const { matchGramerCategory } = await import("@/lib/dropbazar/categories");
  const cats = [
    { id: "cat-fashion", name: "Fashion", slug: "fashion" }, { id: "cat-home-living", name: "Home & Living", slug: "home-living" },
    { id: "cat-electronics", name: "Electronics", slug: "electronics" }, { id: "cat-beauty-care", name: "Beauty & Care", slug: "beauty-care" }
  ];
  assert.equal(matchGramerCategory(["লেডিস শাল"], cats), "cat-fashion");
  assert.equal(matchGramerCategory([null, "Premium Ladies Winter Poncho"], cats), "cat-fashion");
  assert.equal(matchGramerCategory(["কম্বল"], cats), "cat-home-living");
  assert.equal(matchGramerCategory(["গ্যাজেট"], cats), "cat-electronics");
  assert.equal(matchGramerCategory(["Fashion"], cats), "cat-fashion");
  assert.equal(matchGramerCategory(["কিছু অজানা"], cats), null);
});
