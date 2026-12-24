import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (file: string) => readFileSync(file, "utf8");

/** Delete / Restore / Unpublish / price edit, featured slots and the video setting are admin-only. */
test("admin-only APIs: every handler checks the admin role; changes are CSRF / rate limited", () => {
  const routes = ["src/app/api/admin/catalog/route.ts", "src/app/api/admin/homepage/featured/route.ts", "src/app/api/admin/homepage/video/route.ts", "src/app/api/admin/dropbazar/route.ts", "src/app/api/admin/store-products/route.ts", "src/app/api/admin/stores/[vendorId]/route.ts", "src/app/api/admin/marketing/email-reminders/route.ts"];
  for (const file of routes) {
    const source = read(file);
    for (const method of source.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\(/g)) {
      const body = source.slice(method.index!, method.index! + 900);
      // isOwnerRole = Master Admin only (stricter than any admin).
      assert.match(body, /isAdminRole\(session\.user\.role\)|isOwnerRole\(session\.user\.role\)|requireAdminSession\(\)|guardDropbazarAdmin\(/, `${file} ${method[1]} must check the admin role`);
      if (method[1] !== "GET") assert.match(body, /protectMutation\(|guardDropbazarAdmin\(request, "[a-z-]+"\)|guardAdminMutation\(request, "[a-z-]+"/, `${file} ${method[1]} must be CSRF/rate limited`);
    }
  }
  assert.match(read("src/app/api/admin/homepage/featured/route.ts"), /return session\?\.user\?\.id && isAdminRole\(session\.user\.role\)/);
});

test("admin pages require an admin session", () => {
  for (const file of ["src/app/admin/catalog/page.tsx", "src/app/admin/homepage/page.tsx", "src/app/admin/dropbazar/page.tsx", "src/app/admin/stores/page.tsx", "src/app/admin/stores/[vendorId]/page.tsx", "src/app/admin/catalog/new/page.tsx", "src/app/admin/marketing/email-reminders/page.tsx", "src/app/admin/marketing/seo-health/page.tsx"]) {
    assert.match(read(file), /requireAdmin\(\)/, `${file} must call requireAdmin`);
  }
});

test("vendors cannot undo an admin unpublish / delete, and permanent delete needs Trash first", () => {
  const vendorRoute = read("src/app/api/vendor/products/[productId]/route.ts");
  assert.match(vendorRoute, /isModeratedProductStatus\(product\.status\) && \(parsed\.data\.status !== undefined \|\| parsed\.data\.isActive !== undefined\)/);
  const catalog = read("src/lib/admin-catalog.ts");
  assert.match(catalog, /if \(!product\.deletedAt\) \{ skipped\.push/);
  assert.match(catalog, /orderItem\.count/);
});

test("supplier syncs never overwrite an admin-set price", () => {
  const dropbazar = read("src/lib/dropbazar/import.ts");
  assert.match(dropbazar, /link\.priceLocked \? \{\} : \{ price: prices\.basePrice/);
  assert.match(dropbazar, /link\.priceLocked \? \{\} : \{ priceAdjustment/);
  const cj = read("src/lib/cj/sync.ts");
  assert.match(cj, /if \(!link\.priceLocked && oldPrice !== prices\.basePrice\)/);
  assert.match(cj, /if \(!link\.priceLocked && variant\.productVariantId\)/);
  const edit = read("src/lib/admin-catalog.ts");
  assert.match(edit, /dropbazarProductLink\.update\(\{ where: \{ id: product\.dropbazarLink\.id \}, data: \{ priceLocked: true \} \}\)/);
  assert.match(edit, /cjProductLink\.update\(\{ where: \{ id: product\.cjLink\.id \}, data: \{ priceLocked: true \} \}\)/);
  // Nothing in the supplier code writes vendorId (store ownership) or compareAt (discount).
  for (const file of ["src/lib/dropbazar/import.ts", "src/lib/dropbazar/runtime.ts", "src/lib/cj/sync.ts"]) {
    const source = read(file).replace(/vendorId: vendor\.id/g, "");
    assert.doesNotMatch(source, /product\.update[^;]*vendorId/, `${file} must not change the store`);
    assert.doesNotMatch(source, /compareAt/, `${file} must not change the discount`);
  }
});

test("only the Master Admin can delete, bulk delete, restore from Trash or delete permanently", async () => {
  const { catalogActionAllowed } = await import("@/lib/admin-catalog");
  assert.equal(catalogActionAllowed("delete", false), false);
  assert.equal(catalogActionAllowed("purge", false), false);
  assert.equal(catalogActionAllowed("unpublish", false), true);
  assert.equal(catalogActionAllowed("restore", false), true); // republish only; Trash restore is refused per product
  for (const action of ["delete", "purge", "restore", "unpublish"] as const) assert.equal(catalogActionAllowed(action, true), true);
  const catalog = read("src/lib/admin-catalog.ts");
  assert.match(catalog, /action === "restore" && product\.deletedAt && !actor\.isOwner/);
  const route = read("src/app/api/admin/catalog/route.ts");
  assert.match(route, /const isOwner = isOwnerRole\(session\.user\.role\)/);
  assert.match(route, /!catalogActionAllowed\(parsed\.data\.action, isOwner\)\) \{\s*return NextResponse\.json\(\{ error: new CatalogPermissionError\(\)\.message \}, \{ status: 403 \}\)/);
  const page = read("src/app/admin/catalog/page.tsx");
  assert.match(page, /requested === "trash" && !isOwner \? "all"/);
});
