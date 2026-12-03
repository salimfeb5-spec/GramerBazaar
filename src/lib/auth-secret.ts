import { randomBytes } from "node:crypto";

export function getAuthSecret() {
  const configured = process.env.AUTH_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV !== "development") return undefined;
  const globalForAuth = globalThis as typeof globalThis & { developmentAuthSecret?: string };
  globalForAuth.developmentAuthSecret ??= randomBytes(32).toString("base64url");
  return globalForAuth.developmentAuthSecret;
}
