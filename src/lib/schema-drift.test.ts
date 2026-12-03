import { test } from "node:test";
import assert from "node:assert/strict";
import { expectedColumns, missingColumns } from "@/lib/schema-drift";

test("schema drift: reports expected columns missing from the database", () => {
  const expected = [{ table: "Vendor", column: "id" }, { table: "Vendor", column: "payoutMethod" }, { table: "Order", column: "guestCheckout" }];
  const actual = [{ table_name: "Vendor", column_name: "id" }, { table_name: "Order", column_name: "guestCheckout" }];
  assert.deepEqual(missingColumns(expected, actual), ["Vendor.payoutMethod"]);
  assert.deepEqual(missingColumns(expected, [...actual, { table_name: "Vendor", column_name: "payoutMethod" }]), []);
});

test("schema drift: expected columns come from the Prisma schema", () => {
  const columns = expectedColumns().map(({ table, column }) => `${table}.${column}`);
  for (const key of ["Vendor.payoutMethod", "VendorPayout.payoutProvider", "Order.guestCheckout", "User.isGuest", "Vendor.hideEarningsTab"]) assert.ok(columns.includes(key), key);
});
