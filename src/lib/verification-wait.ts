import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { getAuthSecret } from "@/lib/auth-secret";

export const verificationWaitCookie = "verification-wait";
export const verificationWaitSeconds = 24 * 60 * 60;

const payloadSchema = z.object({ userId: z.string().min(1).max(128), expires: z.number().int() });

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update("verification-wait:").update(payload).digest();
}

export function createVerificationWaitProof(userId: string) {
  const secret = getAuthSecret();
  if (!secret) throw new Error("Auth secret is required for verification status.");
  const payload = Buffer.from(JSON.stringify({ userId, expires: Date.now() + verificationWaitSeconds * 1000 })).toString("base64url");
  return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

export function readVerificationWaitProof(value: string | undefined) {
  const secret = getAuthSecret();
  if (!secret) throw new Error("Auth secret is required for verification status.");
  if (!value || value.length > 1024) return null;
  const parts = value.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) return null;
  const supplied = Buffer.from(parts[1], "base64url");
  const expected = signature(parts[0], secret);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = payloadSchema.safeParse(decoded);
  if (!parsed.success || parsed.data.expires <= Date.now()) return null;
  return parsed.data.userId;
}
