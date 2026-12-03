import assert from "node:assert/strict";
import test from "node:test";
import { resolveSessionTime, wasSessionRevokedByPasswordReset } from "@/lib/auth-session-time";

test("a refreshed JWT keeps the original sign-in time for reset revocation", () => {
  const signedIn = resolveSessionTime({}, true, 1_000);
  const refreshed = resolveSessionTime({ authTimeMs: signedIn.authTimeMs, iat: 5 }, false, 5_000);

  assert.equal(refreshed.authTimeMs, 1_000);
  assert.equal(wasSessionRevokedByPasswordReset(new Date(2_000), refreshed), true);
});

test("legacy sessions without a stable sign-in time are revoked after a password reset", () => {
  const legacySession = resolveSessionTime({ iat: 5 }, false, 5_000);

  assert.equal(wasSessionRevokedByPasswordReset(new Date(2_000), legacySession), true);
});

test("a new sign-in after a password reset remains valid", () => {
  const signedIn = resolveSessionTime({ iat: 1 }, true, 3_000);

  assert.equal(wasSessionRevokedByPasswordReset(new Date(2_000), signedIn), false);
});

test("a sign-in at the exact password-change timestamp is revoked", () => {
  const signedIn = resolveSessionTime({}, true, 2_000);

  assert.equal(wasSessionRevokedByPasswordReset(new Date(2_000), signedIn), true);
});
