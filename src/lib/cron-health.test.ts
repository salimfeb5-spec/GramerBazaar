import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateCron } from "@/lib/cron-health";

const now = Date.parse("2026-11-21T12:00:00Z");
const hoursAgo = (hours: number) => new Date(now - hours * 3600_000).toISOString();

test("cron health: missing CRON_SECRET fails critical jobs", () => {
  assert.equal(evaluateCron("process-order-holds", {}, false, now).status, "fail");
  assert.equal(evaluateCron("merchant-feed", {}, false, now).status, "warn");
});

test("cron health: never ran is a warning, recent success is ok", () => {
  assert.equal(evaluateCron("marketing", {}, true, now).status, "warn");
  assert.equal(evaluateCron("marketing", { lastSuccessAt: hoursAgo(3), lastRunAt: hoursAgo(3), lastOk: true }, true, now).status, "ok");
});

test("cron health: stale, failed and rejected runs", () => {
  assert.equal(evaluateCron("process-order-holds", { lastSuccessAt: hoursAgo(30), lastRunAt: hoursAgo(30), lastOk: true }, true, now).status, "fail");
  assert.equal(evaluateCron("process-order-holds", { lastSuccessAt: hoursAgo(25), lastRunAt: hoursAgo(1), lastOk: false, lastError: "boom" }, true, now).status, "fail");
  const rejected = evaluateCron("marketing", { lastSuccessAt: hoursAgo(20), lastRejectedAt: hoursAgo(1) }, true, now);
  assert.equal(rejected.status, "fail");
  assert.match(rejected.detail, /rejected/);
  assert.equal(evaluateCron("marketing", { lastSuccessAt: hoursAgo(1), lastOk: true, lastRejectedAt: hoursAgo(5) }, true, now).status, "ok");
});
