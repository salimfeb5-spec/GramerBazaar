import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_SUBCATEGORIES, subcategoryLabel, subcategorySlug } from "@/lib/subcategories";

const MAIN = ["home-living", "fashion", "electronics", "beauty-care", "food-grocery", "artisan-finds", "books"];

test("defaults: 32 subcategories under the 7 main categories, each with a Bengali name, no duplicates", () => {
  assert.equal(DEFAULT_SUBCATEGORIES.length, 32);
  assert.deepEqual([...new Set(DEFAULT_SUBCATEGORIES.map((sub) => sub.categorySlug))], MAIN);
  const keys = DEFAULT_SUBCATEGORIES.map((sub) => `${sub.categorySlug}/${sub.slug}`);
  assert.equal(new Set(keys).size, keys.length);
  for (const sub of DEFAULT_SUBCATEGORIES) {
    assert.equal(sub.slug, subcategorySlug(sub.name), sub.name);
    assert.match(sub.nameBn, /[ঀ-৿]/, sub.name);
  }
  assert.deepEqual(DEFAULT_SUBCATEGORIES.filter((sub) => sub.categorySlug === "fashion").map((sub) => sub.name), ["Men's Fashion", "Women's Fashion", "Kids' Fashion", "Shoes & Bags", "Watches & Accessories"]);
});

test("migration seeds exactly the defaults, idempotently, without touching categories or products", () => {
  const sql = readFileSync("prisma/migrations/20261216000000_subcategories/migration.sql", "utf8");
  for (const sub of DEFAULT_SUBCATEGORIES) assert.ok(sql.includes(`'${sub.categorySlug}', '${sub.slug}'`), sub.slug);
  assert.match(sql, /ON CONFLICT DO NOTHING/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "subcategoryId" TEXT;/);
  assert.doesNotMatch(sql, /DELETE FROM|UPDATE "Product"|UPDATE "Category"|DROP /i);
});

test("labels and slugs", () => {
  assert.equal(subcategorySlug("Women's Fashion"), "womens-fashion");
  assert.equal(subcategorySlug("Kitchen & Dining"), "kitchen-dining");
  assert.equal(subcategoryLabel({ name: "Skincare", nameBn: "ত্বকের যত্ন" }, "bn"), "ত্বকের যত্ন");
  assert.equal(subcategoryLabel({ name: "Skincare", nameBn: "ত্বকের যত্ন" }, "en"), "Skincare");
  assert.equal(subcategoryLabel({ name: "Custom", nameBn: null }, "bn"), "Custom");
});
