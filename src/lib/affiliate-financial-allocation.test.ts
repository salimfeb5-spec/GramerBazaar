import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateAffiliateRefund, calculateAffiliateSaleAllocation } from "./affiliate-financial-allocation";

test("vendor-funded affiliate sale allocation preserves the recorded marketplace fee", () => {
  const sale = { saleCents: 10000, marketplaceCents: 500, vendorCents: 9500, affiliateBasisPoints: 300, attributed: true, programEnabled: true };
  assert.deepEqual(calculateAffiliateSaleAllocation(sale), { vendor: 9200, marketplace: 500, affiliate: 300 });
  assert.deepEqual(calculateAffiliateSaleAllocation({ ...sale, affiliateBasisPoints: 500 }), { vendor: 9000, marketplace: 500, affiliate: 500 });
  assert.deepEqual(calculateAffiliateSaleAllocation({ ...sale, programEnabled: false }), { vendor: 9500, marketplace: 500, affiliate: 0 });
  assert.deepEqual(calculateAffiliateSaleAllocation({ ...sale, attributed: false }), { vendor: 9500, marketplace: 500, affiliate: 0 });
  assert.deepEqual(calculateAffiliateSaleAllocation({ ...sale, marketplaceCents: 476, vendorCents: 9524 }), { vendor: 9224, marketplace: 476, affiliate: 300 });
  assert.deepEqual(calculateAffiliateSaleAllocation({ ...sale, saleCents: 1, marketplaceCents: 0, vendorCents: 1, affiliateBasisPoints: 5000 }), { vendor: 0, marketplace: 0, affiliate: 1 });
  assert.throws(() => calculateAffiliateSaleAllocation({ ...sale, affiliateBasisPoints: 9600 }), /exceeds vendor proceeds/);
  assert.throws(() => calculateAffiliateSaleAllocation({ ...sale, vendorCents: 9499 }), /do not reconcile/);
  assert.throws(() => calculateAffiliateSaleAllocation({ ...sale, programEnabled: false, affiliateBasisPoints: 10001 }), /rate/);
});

test("partial and complete refunds reverse the three recorded shares", () => {
  const total = { vendor: 9200, marketplace: 500, affiliate: 300 };
  assert.deepEqual(allocateAffiliateRefund(total, 2500, { amount: 0, vendor: 0, marketplace: 0, affiliate: 0 }), { vendor: 2300, marketplace: 125, affiliate: 75 });
  assert.deepEqual(allocateAffiliateRefund(total, 10000, { amount: 0, vendor: 0, marketplace: 0, affiliate: 0 }), total);
  assert.throws(() => allocateAffiliateRefund(total, 10001, { amount: 0, vendor: 0, marketplace: 0, affiliate: 0 }), /reconcile/);
  assert.throws(() => allocateAffiliateRefund(total, 1, { amount: 2, vendor: 0, marketplace: 0, affiliate: 1 }), /reconcile/);
});

test("cent-by-cent reversals reconcile for all small three-way distributions", () => {
  for (let vendor = 0; vendor <= 12; vendor++) {
    for (let marketplace = 0; marketplace <= 12; marketplace++) {
      for (let affiliate = 0; affiliate <= 12; affiliate++) {
        const total = { vendor, marketplace, affiliate };
        const sum = vendor + marketplace + affiliate;
        if (!sum) continue;
        const previous = { amount: 0, vendor: 0, marketplace: 0, affiliate: 0 };
        for (let i = 0; i < sum; i++) {
          const allocation = allocateAffiliateRefund(total, 1, previous);
          assert.equal(allocation.vendor + allocation.marketplace + allocation.affiliate, 1);
          assert.ok(allocation.vendor >= 0 && allocation.marketplace >= 0 && allocation.affiliate >= 0);
          previous.amount++;
          previous.vendor += allocation.vendor;
          previous.marketplace += allocation.marketplace;
          previous.affiliate += allocation.affiliate;
        }
        assert.deepEqual(previous, { amount: sum, ...total });
      }
    }
  }
});

test("refunds reconcile for previously reversed shares and arbitrary subsequent amounts", () => {
  const total = { vendor: 4, marketplace: 3, affiliate: 2 };
  for (let vendor = 0; vendor <= total.vendor; vendor++) {
    for (let marketplace = 0; marketplace <= total.marketplace; marketplace++) {
      for (let affiliate = 0; affiliate <= total.affiliate; affiliate++) {
        const previous = { vendor, marketplace, affiliate, amount: vendor + marketplace + affiliate };
        for (let amount = 0; amount <= 9 - previous.amount; amount++) {
          const allocation = allocateAffiliateRefund(total, amount, previous);
          assert.equal(allocation.vendor + allocation.marketplace + allocation.affiliate, amount);
          for (const key of ["vendor", "marketplace", "affiliate"] as const) {
            assert.ok(allocation[key] >= 0);
            assert.ok(previous[key] + allocation[key] <= total[key]);
          }
        }
      }
    }
  }
});

test("allocation handles large safe integer cents without multiplication overflow", () => {
  const total = { vendor: 9_000_000_000_000, marketplace: 500_000_000_000, affiliate: 500_000_000_000 };
  assert.deepEqual(allocateAffiliateRefund(total, 5_000_000_000_000, { amount: 0, vendor: 0, marketplace: 0, affiliate: 0 }), {
    vendor: 4_500_000_000_000, marketplace: 250_000_000_000, affiliate: 250_000_000_000
  });
});
