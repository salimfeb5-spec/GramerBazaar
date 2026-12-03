/**
 * Security audit trail (SecurityAuditEvent): sign-ins, OTP checks, biometric enrollment, payout-area
 * access, trusted devices, sessions and email changes. Shown at /admin/security-audit.
 * Writes never throw: an audit failure must not block the user action that triggered it.
 */
import { prisma } from "@/lib/prisma";

export type SecurityAction =
  | "LOGIN_SUCCESS" | "LOGIN_FAILED" | "LOGIN_PASSKEY" | "LOGIN_PASSKEY_FAILED" | "LOGOUT"
  | "SESSION_REVOKED" | "SESSION_EXPIRED"
  | "OTP_SENT" | "OTP_VERIFIED" | "OTP_FAILED" | "OTP_LOCKED"
  | "PAYOUT_ACCESS_GRANTED" | "PAYOUT_ACCESS_REQUIRED" | "TRUSTED_DEVICE_ADDED" | "TRUSTED_DEVICE_REVOKED"
  | "BIOMETRIC_ENROLLED" | "BIOMETRIC_REMOVED" | "BIOMETRIC_ENROLL_FAILED"
  | "EMAIL_CHANGED" | "PASSWORD_CHANGED"
  | "SECONDARY_EMAIL_PENDING" | "SECONDARY_EMAIL_VERIFIED" | "SECONDARY_EMAIL_REMOVED"
  | "EARNINGS_ACCESS_HIDDEN" | "EARNINGS_ACCESS_RESTORED" | "EARNINGS_ACCESS_BLOCKED";

export type RequestContext = { ip: string | null; userAgent: string | null };

export function requestContextFrom(headers: Headers | null | undefined): RequestContext {
  if (!headers) return { ip: null, userAgent: null };
  const forwarded = headers.get("x-forwarded-for");
  const ip = headers.get("x-real-ip")?.trim() || forwarded?.split(",").at(0)?.trim() || null;
  return { ip: ip?.slice(0, 64) ?? null, userAgent: headers.get("user-agent")?.slice(0, 400) ?? null };
}

/** Request context inside server components / route handlers / auth callbacks (next/headers). */
export async function currentRequestContext(): Promise<RequestContext> {
  try {
    const { headers } = await import("next/headers");
    return requestContextFrom(await headers());
  } catch {
    return { ip: null, userAgent: null };
  }
}

/** "iPhone · Safari", "Windows · Chrome", … for device lists. */
export function deviceLabel(userAgent: string | null | undefined) {
  if (!userAgent) return "Unknown device";
  const os = /iPhone/.test(userAgent) ? "iPhone"
    : /iPad/.test(userAgent) ? "iPad"
      : /Android/.test(userAgent) ? "Android"
        : /Windows/.test(userAgent) ? "Windows"
          : /Mac OS X|Macintosh/.test(userAgent) ? "Mac"
            : /Linux/.test(userAgent) ? "Linux" : "Device";
  const browser = /Edg\//.test(userAgent) ? "Edge"
    : /OPR\/|Opera/.test(userAgent) ? "Opera"
      : /SamsungBrowser/.test(userAgent) ? "Samsung Internet"
        : /CriOS|Chrome\//.test(userAgent) ? "Chrome"
          : /FxiOS|Firefox\//.test(userAgent) ? "Firefox"
            : /Safari\//.test(userAgent) ? "Safari" : "Browser";
  return `${os} · ${browser}`;
}

export async function logSecurityEvent(
  action: SecurityAction,
  input: { userId?: string | null; detail?: string | null; context?: RequestContext | null }
) {
  try {
    const context = input.context ?? await currentRequestContext();
    await prisma.securityAuditEvent.create({
      data: {
        userId: input.userId ?? null,
        action,
        ip: context.ip,
        userAgent: context.userAgent,
        detail: input.detail?.slice(0, 1000) ?? null
      }
    });
  } catch (error) {
    console.error("Security audit write failed.", { action, error });
  }
}
