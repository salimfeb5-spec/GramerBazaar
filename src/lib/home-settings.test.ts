import { test } from "node:test";
import assert from "node:assert/strict";
import { normaliseSlots, youtubeEmbedUrl, youtubeVideoId } from "@/lib/home-settings";
import { priceFields, profitOf } from "@/lib/admin-catalog";
import { homepageRails } from "@/lib/catalog-server";
import { profitPreview } from "@/app/admin/catalog/AdminCatalog";

test("youtube: every common URL form gives the video id; other links are refused", () => {
  const id = "dQw4w9WgXcQ";
  for (const url of [
    `https://www.youtube.com/watch?v=${id}`, `https://youtube.com/watch?v=${id}&t=42s`, `https://m.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}`, `https://youtu.be/${id}?si=abc`, `https://www.youtube.com/shorts/${id}`, `https://www.youtube.com/embed/${id}`,
    `https://www.youtube.com/live/${id}`, `youtube.com/watch?v=${id}`, id
  ]) assert.equal(youtubeVideoId(url), id, url);
  for (const url of ["", "https://vimeo.com/123", "https://www.youtube.com/channel/UC123", "https://evil.example/watch?v=dQw4w9WgXcQ", "javascript:alert(1)"]) assert.equal(youtubeVideoId(url), null, url);
  assert.equal(youtubeEmbedUrl(id), `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1`);
});

test("featured slots: always exactly 15, blanks become null", () => {
  assert.deepEqual(normaliseSlots(["a", "", null, "b"]), ["a", null, null, "b", ...Array(11).fill(null)]);
  assert.equal(normaliseSlots("junk").length, 15);
  assert.equal(normaliseSlots(Array(20).fill("x")).length, 15);
});

test("homepage featured grid: slots in order first, then featured, then newest; 15 cards, never SOLD", () => {
  const product = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, description: "", price: 1, rating: 0, reviewCount: 0, ...extra }) as never;
  const products = [product("a", { createdAt: "2026-01-01" }), product("b", { createdAt: "2026-01-02" }), product("c", { badge: "Featured", createdAt: "2026-01-03" }), product("d", { createdAt: "2026-01-04" }), product("s", { status: "SOLD", createdAt: "2026-02-01" })];
  assert.deepEqual(homepageRails(products, ["d", null, "x-gone", "b"]).featured.map((item: { id: string }) => item.id), ["d", "b", "c", "a"]);
  assert.deepEqual(homepageRails(products, []).featured.map((item: { id: string }) => item.id), ["c", "d", "b", "a"]);
  const many = Array.from({ length: 30 }, (_, index) => product(`p${index}`, { createdAt: `2026-01-${String(index + 1).padStart(2, "0")}` }));
  assert.equal(homepageRails(many, []).featured.length, 15);
});

test("pricing: Original Price above Selling Price shows a discount; customers pay the selling price", () => {
  assert.deepEqual(priceFields(600, null), { price: 600, compareAt: null });
  assert.deepEqual(priceFields(1200, 1500), { price: 1200, compareAt: 1500 });
  assert.deepEqual(priceFields(600, 600), { price: 600, compareAt: null });
  assert.throws(() => priceFields(800, 650));
  assert.throws(() => priceFields(0, null));
  assert.deepEqual(profitOf(600, 400), { profit: 200, margin: 33.3 });
  assert.equal(profitOf(600, null), null);
  assert.deepEqual(profitPreview(600, 400), { customerPrice: 600, profit: 200, margin: 33.3 });
  assert.equal(profitPreview(350, 400).profit, -50);
});
