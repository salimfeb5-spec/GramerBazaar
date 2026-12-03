import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateReversal } from "./payment-reversal";
import { classifyDisputeOutcome } from "./paypal-disputes";

const parts = (map: Map<string, number>) => Object.fromEntries(map);
const sum = (map: Map<string, number>) => [...map.values()].reduce((total, value) => total + value, 0);

test("full reversal returns every remaining component exactly", () => {
  // $100 order: vendor 85, commission 15 (the worked example).
  const result = allocateReversal([{ key: "v:1", cents: 8500 }, { key: "c:1", cents: 1500 }, { key: "shipping", cents: 0 }], 10000);
  assert.deepEqual(parts(result), { "v:1": 8500, "c:1": 1500, shipping: 0 });
});

test("full reversal with an affiliate splits 75 / 15 / 10", () => {
  const result = allocateReversal([{ key: "v:1", cents: 7500 }, { key: "c:1", cents: 1500 }, { key: "a:1", cents: 1000 }], 10000);
  assert.deepEqual(parts(result), { "v:1": 7500, "c:1": 1500, "a:1": 1000 });
});

test("partial reversal is proportional, sums exactly and never exceeds a component", () => {
  const components = [{ key: "v:a", cents: 4250 }, { key: "c:a", cents: 750 }, { key: "v:b", cents: 3333 }, { key: "c:b", cents: 667 }, { key: "shipping", cents: 1000 }];
  for (const amount of [1, 33, 999, 3000, 9999, 9998]) {
    const result = allocateReversal(components, amount);
    assert.equal(sum(result), amount, `sum for ${amount}`);
    for (const component of components) assert.ok((result.get(component.key) ?? 0) <= component.cents);
  }
  const half = allocateReversal([{ key: "v", cents: 8500 }, { key: "c", cents: 1500 }], 5000);
  assert.deepEqual(parts(half), { v: 4250, c: 750 });
});

test("a request larger than what is left is capped (no double reversal)", () => {
  // e.g. a return refund already took $40 of vendor share; the chargeback asks for the full $100.
  const result = allocateReversal([{ key: "v", cents: 4500 }, { key: "c", cents: 1500 }], 10000);
  assert.equal(sum(result), 6000);
  assert.deepEqual(parts(allocateReversal([{ key: "v", cents: 0 }], 10000)), { v: 0 });
  assert.equal(sum(allocateReversal([], 500)), 0);
});

test("dispute outcomes", () => {
  assert.equal(classifyDisputeOutcome("RESOLVED_BUYER_FAVOUR"), "LOST");
  assert.equal(classifyDisputeOutcome("ACCEPTED"), "LOST");
  assert.equal(classifyDisputeOutcome("RESOLVED_SELLER_FAVOUR"), "WON");
  assert.equal(classifyDisputeOutcome("CANCELED_BY_BUYER"), "WON");
  assert.equal(classifyDisputeOutcome("DENIED"), "WON");
  assert.equal(classifyDisputeOutcome("RESOLVED_WITH_PAYOUT"), "COVERED_BY_PAYPAL");
  assert.equal(classifyDisputeOutcome("NONE"), "UNKNOWN");
  assert.equal(classifyDisputeOutcome(null), "UNKNOWN");
});
