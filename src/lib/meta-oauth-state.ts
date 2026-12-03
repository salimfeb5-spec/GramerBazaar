import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const metaStateCookie = "gramerbazaar-meta-oauth";
const lifetimeMs = 10 * 60 * 1000;

type State = { nonce: string; adminId: string; expiresAt: number };

function sign(payload: string, secret: string) {
  return createHmac("sha256", secret).update(`meta-oauth:${payload}`).digest("base64url");
}

// The same signed value is sent to Meta as `state` and stored in an httpOnly cookie; the callback requires both to match.
export function createMetaState(adminId: string, secret: string, now = Date.now()) {
  if (!secret) throw new Error("An authentication secret is required for Meta OAuth.");
  const state: State = { nonce: randomBytes(16).toString("base64url"), adminId, expiresAt: now + lifetimeMs };
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

export function readMetaState(value: string | undefined | null, secret: string, now = Date.now()): State | null {
  if (!value || !secret || value.length > 512) return null;
  const parts = value.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) return null;
  const expected = Buffer.from(sign(parts[0], secret));
  const supplied = Buffer.from(parts[1]);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;
  try {
    const state = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as State;
    if (typeof state.nonce !== "string" || typeof state.adminId !== "string" || typeof state.expiresAt !== "number") return null;
    return state.expiresAt > now ? state : null;
  } catch {
    return null;
  }
}

export const metaStateMaxAgeSeconds = lifetimeMs / 1000;
