import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultMarketingSettings, marketingSettingsSchema, parseMarketingSettings } from "./marketing-settings";

test("marketing settings default to disabled with requested limits and timings", () => {
  const defaults = parseMarketingSettings(null);
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.maxPerDay, 1);
  assert.equal(defaults.maxPerWeek, 5);
  assert.deepEqual(defaults.abandonedCart, { enabled: true, firstHours: 24, secondHours: 168, thirdHours: 336 });
  assert.equal(defaults.browse.delayHours, 24);
  assert.equal(defaults.recommendations.delayHours, 168);
  assert.equal(defaults.backInStock.delayHours, 0);
  assert.equal(defaults.priceDrop.delayHours, 0);
  assert.equal(defaults.winBack.delayHours, 720);
  assert.deepEqual(parseMarketingSettings(JSON.stringify(defaults)), defaults);
});

test("rejects malformed configuration and reversed cart schedule", () => {
  assert.throws(() => parseMarketingSettings("{"));
  assert.equal(marketingSettingsSchema.safeParse({ ...defaultMarketingSettings, abandonedCart: { enabled: true, firstHours: 24, secondHours: 1, thirdHours: 336 } }).success, false);
  // Saved before the third reminder existed → migrated to 24 h / 7 d / 14 d, keeping "enabled".
  const legacy = parseMarketingSettings(JSON.stringify({ ...defaultMarketingSettings, abandonedCart: { enabled: false, firstHours: 1, secondHours: 24 } }));
  assert.deepEqual(legacy.abandonedCart, { enabled: false, firstHours: 24, secondHours: 168, thirdHours: 336 });
  assert.equal(marketingSettingsSchema.safeParse({ ...defaultMarketingSettings, maxPerDay: 0 }).success, false);
  assert.equal(marketingSettingsSchema.safeParse({ ...defaultMarketingSettings, maxPerDay: 2 }).success, false);
  assert.equal(marketingSettingsSchema.safeParse({ ...defaultMarketingSettings, maxPerWeek: 6 }).success, false);
  assert.equal(marketingSettingsSchema.safeParse({ ...defaultMarketingSettings, recommendations: { enabled: true, delayHours: 0 } }).success, false);
});
