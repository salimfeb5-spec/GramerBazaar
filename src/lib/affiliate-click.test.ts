import assert from "node:assert/strict";
import { test } from "node:test";
import { readAffiliateClick, signAffiliateClick, parseAffiliateWindowDays } from "./affiliate-click";

test("signed clicks are authenticated, bounded, and expire", () => {
  const now = 1800000000000;
  const click = { affiliateId: "affiliate", linkId: "link", clickedAt: now, expiresAt: now + 30 * 86400000 };
  const token = signAffiliateClick(click, "secret");
  assert.deepEqual(readAffiliateClick(token, "secret", now), click);
  const recordedClick = { ...click, clickId: "2b18c5a6-7690-4bdb-9065-68c5528dc234" };
  assert.deepEqual(readAffiliateClick(signAffiliateClick(recordedClick, "secret"), "secret", now), recordedClick);
  assert.equal(readAffiliateClick(token, "other-secret", now), null);
  assert.equal(readAffiliateClick(`${token.slice(0, -2)}AA`, "secret", now), null);
  assert.equal(readAffiliateClick(token, "secret", click.expiresAt), null);
  assert.equal(readAffiliateClick(token, "secret", now - 1), null);
  assert.throws(() => signAffiliateClick({ ...click, expiresAt: now + 91 * 86400000 }, "secret"));
  assert.throws(() => signAffiliateClick(click, ""));
});

test("attribution window defaults to 30 days and validates configuration", () => {
  assert.equal(parseAffiliateWindowDays(null), 30);
  assert.equal(parseAffiliateWindowDays("90"), 90);
  for (const invalid of ["0", "91", "3.5", "x", ""]) assert.throws(() => parseAffiliateWindowDays(invalid));
});
