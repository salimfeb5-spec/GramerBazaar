import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanCjDescription, cleanCjTitle, findCjTraces } from "@/lib/cj/sanitize";
import { phoneCase } from "@/lib/cj/testing/fixtures";

test("CJ cleanup: title loses CJ, wholesale and CJ SKUs", () => {
  assert.equal(cleanCjTitle(String(phoneCase.detail.productNameEn)), "Shockproof Clear Phone Case");
  assert.equal(cleanCjTitle("Silicone Kitchen Spatula"), "Silicone Kitchen Spatula");
  assert.ok(cleanCjTitle("x ".repeat(200)).length <= 120);
});

test("CJ cleanup: description keeps product facts, drops images, links, supplier and contact info", () => {
  const html = cleanCjDescription(String(phoneCase.detail.description), "Phone Case");
  assert.match(html, /Shockproof clear case with raised edges/);
  assert.match(html, /<li>Material: TPU<\/li>/);
  assert.match(html, /Package includes 1 case/);
  for (const banned of [/<img/i, /href=/i, /cjdropshipping/i, /whatsapp/i, /\+86/, /sales@/, /www\./i, /supplier/i, /wholesale/i, /cf\.cj/i]) assert.doesNotMatch(html, banned);
  assert.deepEqual(findCjTraces(html), []);
});

test("CJ cleanup: trace detector catches every class of CJ leak", () => {
  assert.deepEqual(findCjTraces("Ships via CJPacket"), ["cj-name"]);
  assert.ok(findCjTraces("<img src='https://cf.cjdropshipping.com/a.jpg'>").includes("cj-domain"));
  assert.ok(findCjTraces("Model CJSJ1234567-Black").includes("cj-sku"));
  assert.ok(findCjTraces("mail me: a@b.com").includes("email"));
  assert.ok(findCjTraces("add WeChat 123").includes("messenger"));
  assert.ok(findCjTraces("factory direct price").includes("supplier"));
  assert.ok(findCjTraces("pid 1796078021431009280 here", ["1796078021431009280"]).some((trace) => trace.startsWith("id:")));
  assert.deepEqual(findCjTraces("Heat resistant silicone spatula. Dishwasher safe."), []);
});

test("CJ cleanup: empty or all-supplier description falls back to a clean one-liner", () => {
  assert.equal(cleanCjDescription("<p>Contact supplier on WhatsApp for wholesale.</p>", "Desk Lamp"), "<p>Desk Lamp.</p>");
  assert.equal(cleanCjDescription("", "Desk Lamp"), "<p>Desk Lamp.</p>");
});
