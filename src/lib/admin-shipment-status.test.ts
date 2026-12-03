import assert from "node:assert/strict";
import test from "node:test";
import { adminShipmentStatuses, adminShipmentStatusLabels } from "@/lib/admin-shipment-status";

test("provides the requested admin shipment statuses", () => {
  assert.deepEqual(adminShipmentStatuses.map((status) => adminShipmentStatusLabels[status]), [
    "Pending",
    "Label Created",
    "Picked Up",
    "In Transit",
    "Out For Delivery",
    "Delivered",
    "Exception",
    "Returned",
    "Cancelled"
  ]);
  assert.equal(adminShipmentStatuses[2], "SHIPPED");
});
