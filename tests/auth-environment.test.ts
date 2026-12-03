import assert from "node:assert/strict";
import { test } from "node:test";
import { authEnvironmentDiagnostics } from "../src/lib/auth-environment";

test("reports configured Google credentials without exposing their values", () => {
  const result = authEnvironmentDiagnostics({
    NEXTAUTH_URL: "https://gramerbazaar.com/api/auth?token=private",
    GOOGLE_CLIENT_ID: "example-client-id",
    GOOGLE_CLIENT_SECRET: "example-secret"
  });
  assert.deepEqual(result, {
    nextAuthUrl: "https://gramerbazaar.com",
    authUrl: "not set",
    googleClientIdExists: true,
    googleClientSecretExists: true,
    googleClientIdState: "present",
    googleClientSecretState: "present"
  });
  assert.doesNotMatch(JSON.stringify(result), /example|private/);
});

test("detects malformed URLs and whitespace-only credentials", () => {
  const result = authEnvironmentDiagnostics({
    AUTH_URL: "not a url",
    NEXTAUTH_URL: "https://user:password@example.com",
    GOOGLE_CLIENT_ID: " ",
    GOOGLE_CLIENT_SECRET: "\t"
  });
  assert.equal(result.authUrl, "invalid");
  assert.equal(result.nextAuthUrl, "invalid");
  assert.equal(result.googleClientIdExists, false);
  assert.equal(result.googleClientSecretExists, false);
  assert.equal(result.googleClientIdState, "whitespace only");
  assert.equal(result.googleClientSecretState, "whitespace only");
  assert.doesNotMatch(JSON.stringify(result), /password|example/);
});

test("distinguishes missing and empty Google credentials without logging values", () => {
  const result = authEnvironmentDiagnostics({ GOOGLE_CLIENT_SECRET: "" });
  assert.equal(result.googleClientIdState, "not set");
  assert.equal(result.googleClientSecretState, "empty");
});
