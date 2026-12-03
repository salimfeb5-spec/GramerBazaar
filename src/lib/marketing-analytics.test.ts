import assert from "node:assert/strict";
import { test } from "node:test";
import { classifySource, isVisitorId } from "./analytics";
import { nextRunAfter } from "./marketing-campaigns";
import { audienceCsv } from "./audiences";

test("traffic sources from referrers, click ids and utm tags", () => {
  const site = "gramerbazaar.com";
  assert.equal(classifySource({ referrer: "https://l.facebook.com/", siteHost: site }).source, "FACEBOOK");
  assert.equal(classifySource({ referrer: "https://l.instagram.com/", siteHost: site }).source, "INSTAGRAM");
  assert.equal(classifySource({ referrer: "https://www.tiktok.com/", siteHost: site }).source, "TIKTOK");
  assert.equal(classifySource({ referrer: "https://m.youtube.com/watch", siteHost: site }).source, "YOUTUBE");
  assert.equal(classifySource({ referrer: "https://t.co/abc", siteHost: site }).source, "X");
  assert.equal(classifySource({ referrer: "https://www.google.com/", siteHost: site }).source, "GOOGLE");
  assert.equal(classifySource({ referrer: "https://www.messenger.com/", siteHost: site }).source, "MESSENGER");
  assert.equal(classifySource({ utmSource: "whatsapp", siteHost: site }).source, "WHATSAPP");
  assert.equal(classifySource({ fbclid: true, siteHost: site }).source, "FACEBOOK");
  assert.equal(classifySource({ referrer: "https://gramerbazaar.com/cart", siteHost: site }).source, "DIRECT");
  assert.equal(classifySource({ siteHost: site }).source, "DIRECT");
  assert.equal(classifySource({ referrer: "https://someblog.example/post", siteHost: site }).source, "REFERRAL");
  assert.equal(classifySource({ utmSource: "facebook", utmCampaign: "black-friday", siteHost: site }).campaign, "black-friday");
});

test("visitor ids are random UUIDs only", () => {
  assert.equal(isVisitorId("0b5f4c2e-8d3a-4f6b-9c1d-2e3f4a5b6c7d"), true);
  assert.equal(isVisitorId("user:abc"), false);
  assert.equal(isVisitorId(null), false);
});

test("campaign schedules", () => {
  const from = new Date("2026-11-20T00:00:00.000Z");
  assert.equal(nextRunAfter("DAILY", from)?.toISOString(), "2026-11-21T00:00:00.000Z");
  assert.equal(nextRunAfter("WEEKLY", from)?.toISOString(), "2026-11-27T00:00:00.000Z");
  assert.equal(nextRunAfter("BIWEEKLY", from)?.toISOString(), "2026-12-04T00:00:00.000Z");
  assert.equal(nextRunAfter("MONTHLY", from)?.toISOString(), "2026-12-20T00:00:00.000Z");
  assert.equal(nextRunAfter("ONCE", from), null);
});

test("audience CSV export escapes values and neutralises formulas", () => {
  const csv = audienceCsv([
    { userId: "u1", email: "a@b.com", name: "Doe, Jane", marketingEmailsEnabled: true, lastVisit: null, lastProductViewed: "Saree \"Red\"", source: "FACEBOOK", totalOrders: 2, totalSpend: 120.5 },
    { userId: "u2", email: "c@d.com", name: "=HYPERLINK(\"x\")", marketingEmailsEnabled: false, lastVisit: null, lastProductViewed: null, source: null, totalOrders: 0, totalSpend: 0 }
  ]);
  const lines = csv.split("\r\n");
  assert.equal(lines[1], 'a@b.com,"Doe, Jane",,"Saree ""Red""",FACEBOOK,2,120.50,subscribed');
  assert.equal(lines[2], 'c@d.com,"\'=HYPERLINK(""x"")",,,,0,0.00,unsubscribed');
});
