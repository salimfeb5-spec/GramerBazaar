import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertSupplierStore, lineShares, SupplierStoreError, supplierGrossDifference, supplierSnapshot, VENDOR_PAYABLE_ITEM } from "@/lib/supplier-payout";

const read = (file: string) => readFileSync(file, "utf8");

test("snapshot: Dropshipping.com.bd cost, DropBazar variant cost, normal product none", () => {
  assert.deepEqual(supplierSnapshot({ dropshippingBdLink: { costPrice: 1470 } }, "v1"), { source: "DROPSHIPPING_BD", unitCost: 1470 });
  const dropbazar = { dropbazarLink: { costPrice: 800, variants: [{ productVariantId: "pv-xl", costPrice: 850 }] } };
  assert.deepEqual(supplierSnapshot(dropbazar, "pv-xl"), { source: "DROPBAZAR", unitCost: 850 });
  assert.deepEqual(supplierSnapshot(dropbazar, "pv-other"), { source: "DROPBAZAR", unitCost: 800 });
  assert.deepEqual(supplierSnapshot(dropbazar, null), { source: "DROPBAZAR", unitCost: 800 });
  assert.equal(supplierSnapshot({ dropbazarLink: null, dropshippingBdLink: null }, null), null);
});

test("shares: supplier line → vendor ৳0, marketplace keeps the whole line; normal vendor line unchanged", () => {
  assert.deepEqual(lineShares({ lineTotal: 3900, vendorShare: 3900, marketplaceShare: 0, hasVendor: true, supplier: true }), { vendorEarnings: 0, marketplaceFee: 3900 });
  assert.deepEqual(lineShares({ lineTotal: 3000, vendorShare: 2700, marketplaceShare: 300, hasVendor: true, supplier: false }), { vendorEarnings: 2700, marketplaceFee: 300 });
  assert.deepEqual(lineShares({ lineTotal: 500, vendorShare: 450, marketplaceShare: 50, hasVendor: false, supplier: false }), { vendorEarnings: 0, marketplaceFee: 0 });
  // Shares still add up to the sale (refund and affiliate accounting rely on it).
  const s = lineShares({ lineTotal: 1950, vendorShare: 1950, marketplaceShare: 0, hasVendor: true, supplier: true });
  assert.equal(s.vendorEarnings + s.marketplaceFee, 1950);
});

test("gross difference: selling − supplier cost, normal lines ignored (before delivery and fees)", () => {
  assert.deepEqual(supplierGrossDifference([{ unitPrice: 1950, quantity: 1, supplierUnitCost: 1470 }]), { sales: 1950, supplierCost: 1470, grossDifference: 480 });
  assert.deepEqual(supplierGrossDifference([{ unitPrice: 1950, quantity: 2, supplierUnitCost: 1470 }, { unitPrice: 3000, quantity: 1, supplierUnitCost: null }, { unitPrice: "1200.50", quantity: 1, supplierUnitCost: "1000.25" }]), { sales: 5100.5, supplierCost: 3940.25, grossDifference: 1160.25 });
});

test("store rule: only approved marketplace-owned stores", async () => {
  const db = (store: Record<string, unknown> | null) => ({ vendor: { findUnique: async () => store } }) as never;
  assert.deepEqual(await assertSupplierStore(db({ id: "a", name: "Official", isApproved: true, isMarketplaceOwned: true }), "a"), { id: "a", name: "Official" });
  await assert.rejects(assertSupplierStore(db({ id: "b", name: "Rubel Vendor", isApproved: true, isMarketplaceOwned: false }), "b"), (error: unknown) => error instanceof SupplierStoreError && /independent vendor store/.test(error.message));
  await assert.rejects(assertSupplierStore(db({ id: "c", name: "Draft", isApproved: false, isMarketplaceOwned: true }), "c"), SupplierStoreError);
  await assert.rejects(assertSupplierStore(db(null), "x"), SupplierStoreError);
});

test("payout safety is wired into every payout path and the checkout", () => {
  assert.deepEqual(VENDOR_PAYABLE_ITEM, { supplierSource: null, product: { dropbazarLink: { is: null }, dropshippingBdLink: { is: null }, resellapiLink: { is: null } } });
  for (const file of ["src/lib/order-payment-completion.ts", "src/app/api/stripe/webhook/route.ts", "src/lib/payout-management.ts"]) assert.match(read(file), /vendorId: \{ not: null, notIn: await noPayoutVendorIds\(\) \}(, vendorEarnings: \{ gt: 0 \})?, \.\.\.VENDOR_PAYABLE_ITEM \}/, file);
  const checkout = read("src/app/api/checkout/route.ts");
  assert.match(checkout, /const supplier = supplierSnapshot\(product, variantId\)/);
  assert.match(checkout, /supplierSource: supplier\.source, supplierUnitCost/);
  assert.match(read("src/lib/admin-catalog.ts"), /\(product\.dropbazarLink \|\| product\.dropshippingBdLink \|\| product\.resellapiLink\) && !target\.isMarketplaceOwned/);
  assert.match(read("src/lib/dropbazar/import.ts"), /return await assertSupplierStore\(db, input\.vendorId\)/);
  assert.match(read("src/lib/dropshipping-bd/import.ts"), /return await assertSupplierStore\(db, id\)/);
  // CJ keeps its own rule.
  assert.match(read("src/lib/admin-catalog.ts"), /CJ products can only be moved to the GramerBazaar Official Store or a Sub-Admin store/);
});
