import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const version = "v1";

// The key is 32 random bytes, base64 encoded. Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
export function getSocialEncryptionKey(env: Record<string, string | undefined> = process.env) {
  const configured = env.SOCIAL_TOKEN_ENCRYPTION_KEY?.trim();
  if (!configured) throw new Error("SOCIAL_TOKEN_ENCRYPTION_KEY must be configured to store social tokens.");
  const key = Buffer.from(configured, "base64");
  if (key.length !== 32) throw new Error("SOCIAL_TOKEN_ENCRYPTION_KEY must be 32 bytes encoded as base64.");
  return key;
}

export function isSocialEncryptionConfigured(env: Record<string, string | undefined> = process.env) {
  try {
    getSocialEncryptionKey(env);
    return true;
  } catch {
    return false;
  }
}

// The context binds a ciphertext to its record, so a token copied to another row fails to decrypt.
export function encryptSocialToken(plaintext: string, context: string, key = getSocialEncryptionKey()) {
  if (!plaintext) throw new Error("A token is required.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [version, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(":");
}

export function decryptSocialToken(payload: string, context: string, key = getSocialEncryptionKey()) {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== version) throw new Error("Unsupported social token format.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64url"));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]).toString("utf8");
}
