import { test } from "node:test";
import assert from "node:assert/strict";
import { redactCjDetail } from "@/lib/cj/log";

test("CJ log redaction: credential fields and CJ API keys never reach the log table", () => {
  const redacted = redactCjDetail({ accessToken: "abc", refreshToken: "def", apiKey: "CJ1@api@x", openId: 123, nested: { "CJ-Access-Token": "zzz", ok: 1 }, message: "bad key CJ1234567@api@deadbeef01 used" }) as Record<string, unknown>;
  assert.equal(redacted.accessToken, "[redacted]");
  assert.equal(redacted.refreshToken, "[redacted]");
  assert.equal(redacted.apiKey, "[redacted]");
  assert.equal(redacted.openId, "[redacted]");
  assert.deepEqual(redacted.nested, { "CJ-Access-Token": "[redacted]", ok: 1 });
  assert.equal(redacted.message, "bad key [redacted] used");
});
