import assert from "node:assert/strict";
import { test } from "node:test";
import { GET } from "./route";

test("marketing cron rejects missing and invalid credentials without processing", async () => {
  const original = process.env.CRON_SECRET;
  try {
    process.env.CRON_SECRET = "test-cron-secret";
    assert.equal((await GET(new Request("https://example.test/api/cron/marketing"))).status, 401);
    assert.equal((await GET(new Request("https://example.test/api/cron/marketing", { headers: { authorization: "Bearer invalid" } }))).status, 401);
    delete process.env.CRON_SECRET;
    assert.equal((await GET(new Request("https://example.test/api/cron/marketing", { headers: { authorization: "Bearer test-cron-secret" } }))).status, 401);
  } finally {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  }
});
