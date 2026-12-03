import assert from "node:assert/strict";
import test from "node:test";
import { productImageMediaId } from "@/lib/media-urls";

test("mixed external and stored product images retain their own identities", () => {
  const media = [{ id: "stored-image", position: 1 }];
  assert.equal(productImageMediaId("product", "https://example.test/lead.jpg", 0, media), undefined);
  assert.equal(productImageMediaId("product", "/api/products/product/media/stored-image", 1, media), "stored-image");
});

test("legacy data and positional image references resolve to stored media", () => {
  const media = [{ id: "first", position: 0 }, { id: "second", position: 1 }];
  assert.equal(productImageMediaId("product", "data:image/png;base64,abc", 1, media), "second");
  assert.equal(productImageMediaId("product", "/api/products/product/media/0", 0, media), "first");
  assert.equal(productImageMediaId("product", "/api/products/other/media/first", 0, media), undefined);
});
