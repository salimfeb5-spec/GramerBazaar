import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { MarketingDeliveryError, sendMarketingEmailWithResend } from "./marketing-resend";

const originalFetch = globalThis.fetch;
const originalApiKey = process.env.RESEND_API_KEY;
const originalFrom = process.env.MARKETING_EMAIL_FROM;
const message = { to: "customer@example.test", subject: "Hello", html: "<p>Hello</p>", text: "Hello", idempotencyKey: "campaign/123", marketingEmailId: "message_123" };

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalApiKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = originalApiKey;
  if (originalFrom === undefined) delete process.env.MARKETING_EMAIL_FROM;
  else process.env.MARKETING_EMAIL_FROM = originalFrom;
});

test("sends to Resend with a stable idempotency key and returns the accepted message ID", async () => {
  process.env.RESEND_API_KEY = "test-key";
  process.env.MARKETING_EMAIL_FROM = "Shop <shop@example.test>";
  globalThis.fetch = async (input, init) => {
    assert.equal(input, "https://api.resend.com/emails");
    assert.equal(new Headers(init?.headers).get("Idempotency-Key"), message.idempotencyKey);
    assert.deepEqual(JSON.parse(String(init?.body)), {
      from: process.env.MARKETING_EMAIL_FROM, to: [message.to], subject: message.subject, html: message.html, text: message.text,
      tags: [{ name: "marketing_email_id", value: message.marketingEmailId }]
    });
    return Response.json({ id: "email-id" });
  };
  assert.equal(await sendMarketingEmailWithResend(message), "email-id");
});

test("classifies rejected and ambiguous requests without treating either as delivered", async () => {
  process.env.RESEND_API_KEY = "test-key";
  process.env.MARKETING_EMAIL_FROM = "shop@example.test";
  globalThis.fetch = async () => new Response(null, { status: 429 });
  await assert.rejects(sendMarketingEmailWithResend(message), (error) => error instanceof MarketingDeliveryError && error.outcome === "rejected" && error.status === 429);
  globalThis.fetch = async () => new Response(null, { status: 503 });
  await assert.rejects(sendMarketingEmailWithResend(message), (error) => error instanceof MarketingDeliveryError && error.outcome === "unknown");
  globalThis.fetch = async () => new Response(null, { status: 409 });
  await assert.rejects(sendMarketingEmailWithResend(message), (error) => error instanceof MarketingDeliveryError && error.outcome === "unknown");
  globalThis.fetch = async () => { throw new Error("network error"); };
  await assert.rejects(sendMarketingEmailWithResend(message), (error) => error instanceof MarketingDeliveryError && error.outcome === "unknown");
  globalThis.fetch = async () => Response.json({});
  await assert.rejects(sendMarketingEmailWithResend(message), (error) => error instanceof MarketingDeliveryError && error.outcome === "unknown");
});

test("does not send without configuration or a valid idempotency key", async () => {
  delete process.env.RESEND_API_KEY;
  await assert.rejects(sendMarketingEmailWithResend(message), (error) => error instanceof MarketingDeliveryError && error.outcome === "rejected");
  process.env.RESEND_API_KEY = "test-key";
  process.env.MARKETING_EMAIL_FROM = "shop@example.test";
  await assert.rejects(sendMarketingEmailWithResend({ ...message, idempotencyKey: "" }), (error) => error instanceof MarketingDeliveryError && error.outcome === "rejected");
});
