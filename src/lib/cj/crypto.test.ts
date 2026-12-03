import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { decryptCjSecret, encryptCjSecret, getCjEncryptionKey, isCjEncryptionConfigured, maskedLast4 } from "@/lib/cj/crypto";

const key = randomBytes(32);

test("CJ crypto: round trip, ciphertext never contains the secret", () => {
  const secret = "CJ1234567@api@0123456789abcdef0123456789abcdef";
  const sealed = encryptCjSecret(secret, "apiKey", key);
  assert.ok(!sealed.includes(secret) && !sealed.includes("0123456789abcdef"));
  assert.equal(decryptCjSecret(sealed, "apiKey", key), secret);
  assert.notEqual(encryptCjSecret(secret, "apiKey", key), sealed, "random IV per encryption");
});

test("CJ crypto: a value moved to another field, or decrypted with another key, fails", () => {
  const sealed = encryptCjSecret("token-value", "accessToken", key);
  assert.throws(() => decryptCjSecret(sealed, "refreshToken", key));
  assert.throws(() => decryptCjSecret(sealed, "accessToken", randomBytes(32)));
  const parts = sealed.split(":");
  parts[3] = Buffer.from("tampered").toString("base64url");
  assert.throws(() => decryptCjSecret(parts.join(":"), "accessToken", key));
});

test("CJ crypto: key configuration checks and last-4 masking", () => {
  assert.equal(isCjEncryptionConfigured({}), false);
  assert.equal(isCjEncryptionConfigured({ CJ_TOKEN_ENCRYPTION_KEY: Buffer.from("short").toString("base64") }), false);
  assert.equal(isCjEncryptionConfigured({ CJ_TOKEN_ENCRYPTION_KEY: key.toString("base64") }), true);
  assert.equal(getCjEncryptionKey({ CJ_TOKEN_ENCRYPTION_KEY: key.toString("base64") }).length, 32);
  assert.equal(maskedLast4("CJ1234567@api@abcdef9876"), "9876");
  assert.equal(maskedLast4("short"), "");
});
