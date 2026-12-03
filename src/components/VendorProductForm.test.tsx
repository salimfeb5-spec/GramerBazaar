import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { VendorProductForm } from "@/components/VendorProductForm";

test("existing product images have accessible reorder and removal controls", () => {
  const router = {
    back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {}, bfcacheId: "test"
  };
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <VendorProductForm categories={[]} commissionRate={5} product={{
        id: "product", name: "Product", description: "Product description", categoryId: "category",
        gender: null, ageGroup: null, stock: 1, vendorPrice: 10, shippingIncluded: true, sku: null,
        variants: [], images: [{ id: "first", src: "/first.jpg" }, { id: "second", src: "/second.jpg" }]
      }} />
    </AppRouterContext.Provider>
  );
  assert.match(html, /Main \/ Lead Image/);
  assert.match(html, /aria-label="Move image 1 later"/);
  assert.match(html, /aria-label="Move image 2 earlier"/);
  assert.match(html, /aria-label="Remove image 1"/);
  assert.match(html, /aria-label="Remove image 2"/);
});
