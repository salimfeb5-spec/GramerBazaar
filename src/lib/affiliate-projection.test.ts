import assert from "node:assert/strict";
import { test } from "node:test";
import { projectAffiliateDistribution } from "./affiliate-projection";

test("affiliate commission comes from vendor proceeds, not the marketplace fee", () => {
  assert.deepEqual(projectAffiliateDistribution(10000, 500, 300), { saleCents: 10000, vendorCents: 9200, affiliateCents: 300, marketplaceCents: 500 });
  assert.deepEqual(projectAffiliateDistribution(10000, 500, 500), { saleCents: 10000, vendorCents: 9000, affiliateCents: 500, marketplaceCents: 500 });
  assert.deepEqual(projectAffiliateDistribution(10000, 500, 0), { saleCents: 10000, vendorCents: 9500, affiliateCents: 0, marketplaceCents: 500 });
});

test("projection rounds to cents and flags rates that exceed proceeds", () => {
  assert.equal(projectAffiliateDistribution(1, 0, 5000).affiliateCents, 1);
  assert.equal(projectAffiliateDistribution(10000, 500, 9600).vendorCents, -100);
  assert.throws(() => projectAffiliateDistribution(100, 101, 100));
  assert.throws(() => projectAffiliateDistribution(100, 5, 10001));
});
