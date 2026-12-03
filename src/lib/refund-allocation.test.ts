import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateRefund } from "./refund-allocation";

test("refunds reverse original item shares proportionally", () => {
  assert.deepEqual(allocateRefund(10000, 9000, 1000, 2500, { amount: 0, vendor: 0, commission: 0 }), { vendor: 2250, commission: 250 });
  assert.deepEqual(allocateRefund(10000, 9000, 1000, 10000, { amount: 0, vendor: 0, commission: 0 }), { vendor: 9000, commission: 1000 });
});

test("cumulative rounding reconciles across refunds", () => {
  const prior = { amount: 0, vendor: 0, commission: 0 };
  for (let i = 0; i < 3; i++) {
    const allocation = allocateRefund(3, 2, 1, 1, prior);
    prior.amount++;
    prior.vendor += allocation.vendor;
    prior.commission += allocation.commission;
  }
  assert.deepEqual(prior, { amount: 3, vendor: 2, commission: 1 });
});

test("rejects invalid snapshots, over-refunds and incompatible historical allocations", () => {
  assert.throws(() => allocateRefund(10000, 9000, 999, 100, { amount: 0, vendor: 0, commission: 0 }), /reconcile/);
  assert.throws(() => allocateRefund(10000, 9000, 1000, 10001, { amount: 0, vendor: 0, commission: 0 }), /reconcile/);
  assert.throws(() => allocateRefund(10000, 9000, 1000, 100, { amount: 1000, vendor: 0, commission: 1000 }), /administrator review/);
});
