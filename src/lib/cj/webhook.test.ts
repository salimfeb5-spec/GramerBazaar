import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { cjWebhookUrl, signCjWebhook, verifyCjWebhookSignature } from "@/lib/cj/webhook";

test("CJ webhook signature: Base64(HMAC-SHA256(openId, raw body)), constant-time compare", () => {
  const body = '{"messageId":"1","type":"ORDER","params":{"orderId":"X"}}';
  const expected = createHmac("sha256", "987654").update(body).digest("base64");
  assert.equal(signCjWebhook(body, "987654"), expected);
  assert.equal(verifyCjWebhookSignature(body, expected, "987654"), true);
  assert.equal(verifyCjWebhookSignature(`${body} `, expected, "987654"), false, "any byte change fails");
  assert.equal(verifyCjWebhookSignature(body, expected, "123"), false);
  assert.equal(verifyCjWebhookSignature(body, null, "987654"), false);
  assert.equal(verifyCjWebhookSignature(body, expected, null), false);
  assert.equal(verifyCjWebhookSignature(body, "short", "987654"), false);
});

test("CJ webhook URL: https only, from CJ_WEBHOOK_BASE_URL / site URL", () => {
  assert.equal(cjWebhookUrl({ CJ_WEBHOOK_BASE_URL: "https://gramerbazaar.com/" }), "https://gramerbazaar.com/api/cj/webhook");
  assert.equal(cjWebhookUrl({ NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }), null);
  assert.equal(cjWebhookUrl({ VERCEL_URL: "x-preview.vercel.app" }), "https://x-preview.vercel.app/api/cj/webhook");
});
