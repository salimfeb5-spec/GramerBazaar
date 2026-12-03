import assert from "node:assert/strict";
import { test } from "node:test";
import { Webhook } from "svix";
import { isResendMarketingEventType, parseResendMarketingEvent, verifyResendWebhook } from "./marketing-resend-webhook";

test("verifies the raw body and rejects tampering, missing headers and stale events", () => {
  const secret = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;
  const payload = JSON.stringify({ type: "email.delivered", created_at: "2026-11-10T12:00:00.000Z", data: { email_id: "provider-id", tags: { marketing_email_id: "message-id" } } });
  const timestamp = new Date();
  const headers = new Headers({
    "svix-id": "msg_123",
    "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
    "svix-signature": new Webhook(secret).sign("msg_123", timestamp, payload)
  });
  assert.equal(parseResendMarketingEvent(verifyResendWebhook(payload, headers, secret)).success, true);
  assert.throws(() => verifyResendWebhook(`${payload} `, headers, secret));
  assert.throws(() => verifyResendWebhook(payload, new Headers(), secret));
  const old = new Date(Date.now() - 10 * 60 * 1000);
  headers.set("svix-timestamp", String(Math.floor(old.getTime() / 1000)));
  headers.set("svix-signature", new Webhook(secret).sign("msg_123", old, payload));
  assert.throws(() => verifyResendWebhook(payload, headers, secret));
});

test("distinguishes malformed supported events from unrelated events", () => {
  const invalid = { type: "email.clicked", data: {} };
  assert.equal(isResendMarketingEventType(invalid), true);
  assert.equal(parseResendMarketingEvent(invalid).success, false);
  assert.equal(isResendMarketingEventType({ type: "contact.updated" }), false);
  assert.equal(parseResendMarketingEvent({ type: "email.complained", created_at: "2026-11-10T12:00:00Z", data: { email_id: "id" } }).success, true);
});
