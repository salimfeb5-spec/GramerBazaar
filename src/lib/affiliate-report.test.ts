import assert from "node:assert/strict";
import { test } from "node:test";
import { affiliateLinksCsv } from "./affiliate-report";

test("affiliate report quotes cells, retains totals and neutralizes spreadsheet formulas", () => {
  const report = affiliateLinksCsv([
    { code: "abc", clicks: 4, createdAt: new Date("2026-01-02T03:04:05.000Z"), product: { name: ' =HYPERLINK("https://example.test")' }, vendor: null },
    { code: "def", clicks: 0, createdAt: new Date("2026-01-03T00:00:00.000Z"), product: null, vendor: { name: "Shop,\r\nName" } }
  ]);
  assert.match(report, /"' =HYPERLINK\(""https:\/\/example\.test""\)"/);
  assert.match(report, /"Shop,\r\nName"/);
  assert.match(report, /"\/r\/abc","4","2026-01-02T03:04:05\.000Z"/);
  assert.ok(report.endsWith("\r\n"));
});

test("affiliate report has a header when no links exist", () => {
  assert.equal(affiliateLinksCsv([]), '"Type","Name","Referral path","Visits","Created at (UTC)"\r\n');
});
