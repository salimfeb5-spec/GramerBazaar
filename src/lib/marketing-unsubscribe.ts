import { createHmac, timingSafeEqual } from "node:crypto";
import { getAuthSecret } from "@/lib/auth-secret";

function signature(userId: string, email: string, secret: string) {
  return createHmac("sha256", secret).update("marketing-unsubscribe\0").update(userId).update("\0").update(email.toLowerCase()).digest("base64url");
}

export function createMarketingUnsubscribeToken(userId: string, email: string, secret = getAuthSecret()) {
  if (!secret) throw new Error("AUTH_SECRET must be configured for marketing unsubscribe links.");
  return `${Buffer.from(userId, "utf8").toString("base64url")}.${signature(userId, email, secret)}`;
}

export function unsubscribeTokenUserId(token: string) {
  const [encoded, digest, extra] = token.split(".");
  if (!encoded || !digest || extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(encoded) || !/^[A-Za-z0-9_-]{43}$/.test(digest)) return null;
  const userId = Buffer.from(encoded, "base64url").toString("utf8");
  return userId && Buffer.from(userId).toString("base64url") === encoded && userId.length <= 128 ? userId : null;
}

export function verifyMarketingUnsubscribeToken(token: string, userId: string, email: string, secret = getAuthSecret()) {
  if (!secret) throw new Error("AUTH_SECRET must be configured for marketing unsubscribe links.");
  if (unsubscribeTokenUserId(token) !== userId) return false;
  const expected = Buffer.from(signature(userId, email, secret), "ascii");
  const supplied = Buffer.from(token.split(".")[1], "ascii");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
