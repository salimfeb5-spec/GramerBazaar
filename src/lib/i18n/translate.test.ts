import assert from "node:assert/strict";
import { test } from "node:test";
import { createTranslator, toBengaliDigits } from "./translate";

test("Bengali digits, money and placeholders", () => {
  const t = createTranslator("bn");
  assert.equal(toBengaliDigits("Order 2026"), "Order ২০২৬");
  assert.equal(t.num(1250), "১,২৫০");
  assert.equal(t.money(1250), "৳১,২৫০.০০");
  assert.match(t("Your store has {count} products", { count: 12 }), /১২/);
});

test("English stays English with Latin digits", () => {
  const t = createTranslator("en");
  assert.equal(t("Add product"), "Add product");
  assert.equal(t.num(1250), "1,250");
  assert.equal(t.money(1250), "৳1,250.00");
});

test("runtime text matches placeholder keys", () => {
  const t = createTranslator("bn");
  assert.equal(t("Order GB-1042 shipped - GramerBazaar"), "অর্ডার GB-1042 পাঠানো হয়েছে - GramerBazaar");
  assert.equal(t.status("DELIVERED"), "ডেলিভারি হয়েছে");
  assert.equal(createTranslator("en").status("OUT_FOR_DELIVERY"), "OUT FOR DELIVERY");
});
