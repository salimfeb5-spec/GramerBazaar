import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CartLoadingSkeleton, LoadingSkeleton } from "@/components/LoadingSkeleton";

test("catalog loading skeleton includes product placeholders and accessible status", () => {
  const html = renderToStaticMarkup(<LoadingSkeleton type="catalog" />);
  assert.match(html, /role="status"/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /Loading page/);
  assert.equal((html.match(/skeleton-product-image/g) ?? []).length, 8);
});

test("product, vendor, and cart skeletons match their content", () => {
  assert.match(renderToStaticMarkup(<LoadingSkeleton type="product" />), /skeleton-detail-image/);
  assert.match(renderToStaticMarkup(<LoadingSkeleton type="vendor" />), /skeleton-store-avatar/);
  assert.match(renderToStaticMarkup(<CartLoadingSkeleton />), /Loading shopping bag/);
  assert.match(renderToStaticMarkup(<CartLoadingSkeleton checkout />), /Loading checkout/);
});
