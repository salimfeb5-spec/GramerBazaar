import { test } from "node:test";
import assert from "node:assert/strict";
import { cjProfitCsv, parseReportRange, profitOf } from "@/lib/cj/reports";
import { backoffMs } from "@/lib/cj/jobs";
import { cjOrderSandbox } from "@/lib/cj/orders";

test("CJ profit math", () => {
  assert.deepEqual(profitOf(70, 45), { profit: 25, marginPercent: 35.7 });
  assert.deepEqual(profitOf(10, 12.5), { profit: -2.5, marginPercent: -25 });
  assert.deepEqual(profitOf(10, null), { profit: null, marginPercent: null });
});

test("CJ profit CSV escapes quotes and blocks spreadsheet formula injection", () => {
  const csv = cjProfitCsv([{ cjOrderRowId: "1", orderNumber: '=HYPERLINK("x")', paidAt: new Date("2026-11-29T00:00:00Z"), status: "PAID", customerAmount: 70, cjCost: 45, profit: 25, marginPercent: 35.7, refunded: false, sandbox: true }]);
  const line = csv.trim().split("\n")[1];
  assert.ok(line.startsWith(`"'=HYPERLINK(""x"")"`), line);
  assert.match(line, /,70\.00,45\.00,25\.00,35\.7,no,yes$/);
});

test("CJ report range: defaults to the last 30 days, ignores bad input", () => {
  const now = new Date("2026-11-29T15:00:00Z");
  const range = parseReportRange({}, now);
  assert.equal(range.to.toISOString(), "2026-11-30T00:00:00.000Z");
  assert.equal(range.from.toISOString(), "2026-10-31T00:00:00.000Z");
  const custom = parseReportRange({ from: "2026-11-01", to: "2026-11-15" }, now);
  assert.equal(custom.from.toISOString(), "2026-11-01T00:00:00.000Z");
  assert.equal(custom.to.toISOString(), "2026-11-16T00:00:00.000Z");
  assert.equal(parseReportRange({ from: "'; DROP", to: "nope" }, now).to.toISOString(), "2026-11-30T00:00:00.000Z");
});

test("CJ jobs: exponential backoff capped at 6 h", () => {
  assert.deepEqual([1, 2, 3, 4].map(backoffMs), [60_000, 120_000, 240_000, 480_000]);
  assert.equal(backoffMs(20), 6 * 60 * 60_000);
});

test("CJ orders are sandbox unless CJ_ORDER_SANDBOX=false is set explicitly", () => {
  assert.equal(cjOrderSandbox({}), true);
  assert.equal(cjOrderSandbox({ VERCEL_ENV: "production" }), true);
  assert.equal(cjOrderSandbox({ CJ_ORDER_SANDBOX: "true" }), true);
  assert.equal(cjOrderSandbox({ CJ_ORDER_SANDBOX: "false" }), false);
});
