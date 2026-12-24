import test from "node:test";
import assert from "node:assert/strict";
import { emailTransport, isEmailDeliveryConfigured, sendAccountEmail, sendSmtpEmail, transactionalFrom } from "@/lib/account-email";

const KEYS = ["RESEND_API_KEY", "MARKETING_EMAIL_FROM", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM", "NEXTAUTH_URL"] as const;
function withEnv(values: Partial<Record<(typeof KEYS)[number], string>>, run: () => Promise<void> | void) {
  return async () => {
    const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
    for (const key of KEYS) delete process.env[key];
    Object.assign(process.env, values);
    try { await run(); } finally { for (const key of KEYS) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } }
  };
}
const RESEND = { RESEND_API_KEY: "re_test_not_real", MARKETING_EMAIL_FROM: "GramerBazaar <support@gramerbazaar.com>", NEXTAUTH_URL: "https://gramerbazaar.com" };

test("production setup (Resend only) is a complete email setup", withEnv(RESEND, () => {
  assert.equal(emailTransport(), "resend");
  assert.equal(transactionalFrom(), "GramerBazaar <support@gramerbazaar.com>");
  assert.equal(isEmailDeliveryConfigured(), true);
}));

test("nothing configured → no transport, and sending fails with a clear message", withEnv({ NEXTAUTH_URL: "https://gramerbazaar.com" }, async () => {
  assert.equal(emailTransport(), "none");
  assert.equal(isEmailDeliveryConfigured(), false);
  await assert.rejects(sendAccountEmail("a@b.com", "Reset your GramerBazaar password", "https://x", "x"), /MARKETING_EMAIL_FROM/);
}));

test("MARKETING_EMAIL_FROM alone (no API key) is not enough", withEnv({ MARKETING_EMAIL_FROM: "x@gramerbazaar.com", NEXTAUTH_URL: "https://gramerbazaar.com" }, () => {
  assert.equal(emailTransport(), "none");
}));

test("SMTP still works as a fallback; Resend wins when both are set", withEnv({ SMTP_HOST: "smtp.example.org", SMTP_PORT: "587", SMTP_USER: "u", SMTP_PASSWORD: "p", SMTP_FROM: "Shop <shop@example.org>", NEXTAUTH_URL: "https://gramerbazaar.com" }, () => {
  assert.equal(emailTransport(), "smtp");
  process.env.RESEND_API_KEY = "re_x"; process.env.MARKETING_EMAIL_FROM = "GramerBazaar <support@gramerbazaar.com>";
  assert.equal(emailTransport(), "resend");
  assert.equal(transactionalFrom(), "Shop <shop@example.org>", "an explicit SMTP_FROM is respected");
}));

test("account email is posted to Resend with the verified sender (fetch mocked, nothing sent)", withEnv(RESEND, async () => {
  const original = globalThis.fetch;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify({ id: "email_123" }), { status: 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
  try {
    await sendAccountEmail("rahim@gmail.com", "Reset your GramerBazaar password", "https://gramerbazaar.com/reset-password?token=abc", "Reset your password");
    const id = await sendSmtpEmail({ to: "admin@gramerbazaar.com", subject: "New order", html: "<p>x</p>", text: "x", transactional: true, idempotencyKey: "staff-1" });
    assert.equal(id, "email_123");
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, "https://api.resend.com/emails");
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer re_test_not_real");
    const body = JSON.parse(String(calls[0].init.body));
    assert.equal(body.from, "GramerBazaar <support@gramerbazaar.com>");
    assert.deepEqual(body.to, ["rahim@gmail.com"]);
    assert.match(body.html, /reset-password\?token=abc/);
    assert.equal((calls[1].init.headers as Record<string, string>)["Idempotency-Key"], "staff-1");
  } finally { globalThis.fetch = original; }
}));

test("a Resend rejection becomes an error (so callers queue a retry) without leaking the key", withEnv(RESEND, async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ message: "The gramerbazaar.com domain is not verified." }), { status: 403 })) as unknown as typeof fetch;
  try {
    await assert.rejects(sendAccountEmail("a@b.com", "s", "https://x", "x"), (error: Error) => /HTTP 403/.test(error.message) && !error.message.includes("re_test_not_real"));
    globalThis.fetch = (async () => { throw new TypeError("network down"); }) as unknown as typeof fetch;
    await assert.rejects(sendAccountEmail("a@b.com", "s", "https://x", "x"), /could not be reached/);
  } finally { globalThis.fetch = original; }
}));
