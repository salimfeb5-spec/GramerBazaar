import assert from "node:assert/strict";
import { test } from "node:test";
import { nextExpiry, REMEMBER_ME_MS, SHORT_SESSION_IDLE_MS, SHORT_SESSION_MAX_MS } from "./user-sessions";
import { deviceLabel } from "./security-audit";
import { passwordFingerprint } from "./payout-access";
import { maskEmail } from "./security-otp";
import { parseAuthenticationResponse, parseRegistrationResponse, WebAuthnError } from "./webauthn";

test("Remember Me keeps a device signed in 30 days; otherwise 8 h idle / 24 h max", () => {
  const created = new Date("2026-11-21T00:00:00Z");
  const now = created.getTime();
  assert.equal(nextExpiry(true, created, now).getTime(), now + REMEMBER_ME_MS);
  assert.equal(nextExpiry(false, created, now).getTime(), now + SHORT_SESSION_IDLE_MS);
  const late = now + 20 * 60 * 60 * 1000;
  assert.equal(nextExpiry(false, created, late).getTime(), created.getTime() + SHORT_SESSION_MAX_MS);
});

test("device labels for trusted device lists", () => {
  assert.equal(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"), "iPhone · Safari");
  assert.equal(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0"), "Windows · Edge");
  assert.equal(deviceLabel("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"), "Android · Chrome");
  assert.equal(deviceLabel(null), "Unknown device");
});

test("a password change invalidates payout trusted devices", () => {
  assert.equal(passwordFingerprint("$2a$12$abc"), passwordFingerprint("$2a$12$abc"));
  assert.notEqual(passwordFingerprint("$2a$12$abc"), passwordFingerprint("$2a$12$xyz"));
  assert.equal(passwordFingerprint(null), null);
});

test("masked emails for OTP messages", () => {
  assert.equal(maskEmail("vendor@company.com"), "ve••••@company.com");
});

test("malformed WebAuthn responses are rejected", () => {
  assert.throws(() => parseRegistrationResponse({ id: "x" }), WebAuthnError);
  assert.throws(() => parseAuthenticationResponse({ id: "abc", rawId: "abc", type: "public-key", response: { clientDataJSON: "a", authenticatorData: "b" } }), WebAuthnError);
  const parsed = parseAuthenticationResponse({ id: "abc", rawId: "abc", type: "public-key", response: { clientDataJSON: "a", authenticatorData: "b", signature: "c" } });
  assert.deepEqual(parsed.clientExtensionResults, {});
});
