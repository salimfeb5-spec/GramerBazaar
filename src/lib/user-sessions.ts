/**
 * Signed-in sessions ("Remember Me" and Settings → Security → Trusted devices).
 *
 * The NextAuth JWT carries a UserSession id (token.sid). Each request the JWT callback checks the row:
 * revoked or past expiresAt → the session is disabled (signed out).
 *   Remember Me ON   30 days, extended on activity (stays signed in on that phone / computer)
 *   Remember Me OFF  8 hours of inactivity, at most 24 hours in total
 */
import { prisma } from "@/lib/prisma";
import { deviceLabel, logSecurityEvent, type RequestContext } from "@/lib/security-audit";

export const REMEMBER_ME_MS = 30 * 24 * 60 * 60 * 1000;
export const SHORT_SESSION_IDLE_MS = 8 * 60 * 60 * 1000;
export const SHORT_SESSION_MAX_MS = 24 * 60 * 60 * 1000;
/** Cookie / JWT lifetime: the longest a session can live (Remember Me). The DB row decides earlier ends. */
export const SESSION_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export type SessionMethod = "PASSWORD" | "PASSKEY" | "EMAIL_LINK" | "GOOGLE" | "FACEBOOK" | "OTHER";

export function nextExpiry(rememberMe: boolean, createdAt: Date, now = Date.now()) {
  if (rememberMe) return new Date(now + REMEMBER_ME_MS);
  return new Date(Math.min(now + SHORT_SESSION_IDLE_MS, createdAt.getTime() + SHORT_SESSION_MAX_MS));
}

export async function createUserSession(userId: string, method: SessionMethod, rememberMe: boolean, context: RequestContext) {
  const now = new Date();
  const session = await prisma.userSession.create({
    data: { userId, method, rememberMe, label: deviceLabel(context.userAgent), ip: context.ip, expiresAt: nextExpiry(rememberMe, now, now.getTime()) },
    select: { id: true }
  });
  await logSecurityEvent(method === "PASSKEY" ? "LOGIN_PASSKEY" : "LOGIN_SUCCESS", { userId, context, detail: `${method}${rememberMe ? " · remember me" : ""} · ${deviceLabel(context.userAgent)}` });
  return session.id;
}

/** "active" (and extends a sliding expiry), "revoked" or "expired". Unknown id counts as revoked. */
export async function checkUserSession(sessionId: string, userId: string): Promise<"active" | "revoked" | "expired"> {
  const session = await prisma.userSession.findUnique({ where: { id: sessionId } });
  if (!session || session.userId !== userId || session.revokedAt) return "revoked";
  const now = Date.now();
  if (session.expiresAt.getTime() <= now) {
    await prisma.userSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
    await logSecurityEvent("SESSION_EXPIRED", { userId, detail: `${session.label ?? "Device"} (${session.rememberMe ? "remembered" : "not remembered"})`, context: { ip: null, userAgent: null } });
    return "expired";
  }
  if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await prisma.userSession.update({
      where: { id: sessionId },
      data: { lastSeenAt: new Date(now), expiresAt: nextExpiry(session.rememberMe, session.createdAt, now) }
    }).catch(() => undefined);
  }
  return "active";
}

export async function revokeUserSession(userId: string, sessionId: string, reason: string) {
  const result = await prisma.userSession.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (result.count) await logSecurityEvent("SESSION_REVOKED", { userId, detail: `${reason} (${sessionId})` });
  return result.count > 0;
}

export async function revokeOtherSessions(userId: string, keepSessionId: string | null) {
  const result = await prisma.userSession.updateMany({
    where: { userId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) },
    data: { revokedAt: new Date() }
  });
  if (result.count) await logSecurityEvent("SESSION_REVOKED", { userId, detail: `Signed out ${result.count} other device(s)` });
  return result.count;
}
