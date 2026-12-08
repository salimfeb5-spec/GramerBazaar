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

test("featured slots: always exactly 8, blanks become null", () => {
  assert.deepEqual(normaliseSlots(["a", "", null, "b"]), ["a", null, null, "b", null, null, null, null]);
  assert.equal(normaliseSlots("junk").length, 8);
  assert.equal(normaliseSlots(Array(12).fill("x")).length, 8);
});

test("homepage featured grid follows the slot order and skips products that are not live", () => {
  const product = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, description: "", price: 1, rating: 0, reviewCount: 0, ...extra }) as never;
  const products = [product("a"), product("b"), product("c", { badge: "Featured" }), product("d")];
  assert.deepEqual(homepageRails(products, ["d", null, "x-gone", "b"]).featured.map((item: { id: string }) => item.id), ["d", "b"]);
  assert.deepEqual(homepageRails(products, []).featured.map((item: { id: string }) => item.id), ["c"]);
});

test("price editing: discount price is what customers pay; profit uses it", () => {
  assert.deepEqual(priceFields(600, null), { price: 600, compareAt: null });
  assert.deepEqual(priceFields(800, 650), { price: 650, compareAt: 800 });
  assert.throws(() => priceFields(600, 600));
  assert.throws(() => priceFields(0, null));
  assert.deepEqual(profitOf(600, 400), { profit: 200, margin: 33.3 });
  assert.equal(profitOf(600, null), null);
  assert.deepEqual(profitPreview(600, null, 400), { customerPrice: 600, profit: 200, margin: 33.3 });
  assert.equal(profitPreview(800, 350, 400).profit, -50);
});
