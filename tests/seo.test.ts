import assert from "node:assert/strict";
import { after, test } from "node:test";
import robots from "../src/app/robots";
import { absoluteUrl, breadcrumbLd, siteUrl } from "../src/lib/seo";

const originalEnv = { ...process.env };
after(() => {
  for (const key of ["NODE_ENV", "NEXT_PUBLIC_SITE_URL", "NEXTAUTH_URL"]) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

test("production SEO uses the public origin and rejects conflicting configuration", () => {
  Object.assign(process.env, { NODE_ENV: "production", NEXTAUTH_URL: "http://localhost:3000" });
  delete process.env.NEXT_PUBLIC_SITE_URL;
  assert.equal(siteUrl(), "https://gramerbazaar.com");
  assert.equal(absoluteUrl("/products/example"), "https://gramerbazaar.com/products/example");
  assert.equal(breadcrumbLd([{ name: "Home", path: "/" }]).itemListElement[0].item, "https://gramerbazaar.com/");
  process.env.NEXT_PUBLIC_SITE_URL = "https://gramerbazaar.com/";
  assert.equal(siteUrl(), "https://gramerbazaar.com");
  process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
  assert.throws(() => siteUrl(), /NEXT_PUBLIC_SITE_URL must be/);
});

test("local development retains its local origin", () => {
  Object.assign(process.env, { NODE_ENV: "development", NEXT_PUBLIC_SITE_URL: "", NEXTAUTH_URL: "http://localhost:3000" });
  assert.equal(siteUrl(), "http://localhost:3000");
});

test("robots allows product media while retaining the API disallow rule", () => {
  const rules = robots().rules;
  assert.ok(Array.isArray(rules));
  assert.deepEqual(rules[0].allow, ["/", "/api/products/*/media/"]);
  assert.ok(Array.isArray(rules[0].disallow));
  assert.ok(rules[0].disallow.includes("/api"));
});
