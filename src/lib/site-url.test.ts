import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { configuredSiteOrigins, getSiteUrl } from "./site-url";
import { protectMutation } from "./api-security";

const keys = ["NEXTAUTH_URL", "AUTH_URL", "VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_URL", "DATABASE_URL"] as const;
const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
afterEach(() => { for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } });
function clear() { for (const key of keys) delete process.env[key]; }

test("site URL falls back to the Vercel domain when NEXTAUTH_URL is not set", () => {
  clear();
  process.env.VERCEL_PROJECT_PRODUCTION_URL = "shop.example.com";
  process.env.VERCEL_URL = "gramerbazaar-abc.vercel.app";
  assert.equal(getSiteUrl(), "https://shop.example.com");
  process.env.NEXTAUTH_URL = "https://www.example.com/";
  assert.equal(getSiteUrl(), "https://www.example.com");
  assert.ok(configuredSiteOrigins().has("https://example.com"), "apex twin of the www site is accepted");
});

function post(url: string, origin: string, host?: string) {
  return new Request(url, { method: "POST", headers: { origin, ...(host ? { "x-forwarded-host": host, "x-forwarded-proto": "https" } : {}) } });
}

test("checkout POSTs from the site itself are accepted even if NEXTAUTH_URL differs (www vs apex)", async () => {
  clear();
  process.env.NEXTAUTH_URL = "https://example.com";
  assert.equal(await protectMutation(post("https://example.com/api/checkout", "https://www.example.com", "www.example.com"), { key: `t-${Math.random()}`, limit: 5, windowMs: 1000 }), null);
  assert.equal(await protectMutation(post("https://example.com/api/checkout", "https://example.com"), { key: `t-${Math.random()}`, limit: 5, windowMs: 1000 }), null);
});

test("cross-site POSTs are still blocked", async () => {
  clear();
  process.env.NEXTAUTH_URL = "https://example.com";
  const blocked = await protectMutation(post("https://example.com/api/checkout", "https://evil.test", "example.com"), { key: `t-${Math.random()}`, limit: 5, windowMs: 1000 });
  assert.equal(blocked?.status, 403);
  const noOrigin = await protectMutation(new Request("https://example.com/api/checkout", { method: "POST" }), { key: `t-${Math.random()}`, limit: 5, windowMs: 1000 });
  assert.equal(noOrigin?.status, 403);
});
