import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encryption for CJ secrets (API key, access/refresh tokens, openId) at rest.
 * AES-256-GCM with a context string bound as AAD, so a value copied to another field fails to decrypt.
 * Key: CJ_TOKEN_ENCRYPTION_KEY = 32 random bytes, base64.
 *   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 */
const version = "cj1";

export type CjSecretField = "apiKey" | "accessToken" | "refreshToken" | "openId";

export function getCjEncryptionKey(env: Record<string, string | undefined> = process.env) {
  const configured = env.CJ_TOKEN_ENCRYPTION_KEY?.trim();
  if (!configured) throw new Error("CJ_TOKEN_ENCRYPTION_KEY must be configured to store CJ credentials.");
  const key = Buffer.from(configured, "base64");
  if (key.length !== 32) throw new Error("CJ_TOKEN_ENCRYPTION_KEY must be 32 bytes encoded as base64.");
  return key;
}

export function isCjEncryptionConfigured(env: Record<string, string | undefined> = process.env) {
  try {
    getCjEncryptionKey(env);
    return true;
  } catch {
    return false;
  }
}

const context = (field: CjSecretField) => `cj-connection:default:${field}`;

export function encryptCjSecret(plaintext: string, field: CjSecretField, key = getCjEncryptionKey()) {
  if (!plaintext) throw new Error("A value is required.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context(field)));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [version, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(":");
}

export function decryptCjSecret(payload: string, field: CjSecretField, key = getCjEncryptionKey()) {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== version) throw new Error("Unsupported CJ secret format.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64url"));
  decipher.setAAD(Buffer.from(context(field)));
  decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]).toString("utf8");
}

/** Last 4 characters for display ("••••abcd"); never more. */
export function maskedLast4(value: string) {
  const trimmed = value.trim();
  return trimmed.length >= 8 ? trimmed.slice(-4) : "";
}
