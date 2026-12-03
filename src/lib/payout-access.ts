/**
 * Email-OTP gate for the vendor payout area (Earnings, payout settings, Stripe Connect, PayPal/Venmo).
 *
 * After a correct code the browser gets an httpOnly cookie holding a random token; its hash is a
 * TrustedDevice row (30 days, or 30 minutes when "remember this device" is unchecked). A device stops
 * being trusted when: the cookie is missing (new device / browser), it expired or was revoked, or the
 * account email or password changed after it was trusted.
 */
import { sendSecurityAlert } from "@/lib/notification-recipients";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { currentRequestContext, deviceLabel, logSecurityEvent } from "@/lib/security-audit";

export const PAYOUT_DEVICE_COOKIE = "mub_payout_device";
export const TRUSTED_DEVICE_DAYS = 30;
const SHORT_TRUST_MS = 30 * 60 * 1000;

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** Changes whenever the password changes (any path: profile, reset, admin). Not reversible. */
export function passwordFingerprint(passwordHash: string | null) {
  return passwordHash ? createHash("sha256").update(`pw:${passwordHash}`).digest("hex").slice(0, 32) : null;
}

export type PayoutAccessState = { granted: true; deviceId: string } | { granted: false; reason: "NO_DEVICE" | "EXPIRED" | "EMAIL_CHANGED" | "PASSWORD_CHANGED" | "REVOKED" };

/** Is this browser currently allowed into the payout area for this user? */
export async function checkPayoutAccess(userId: string): Promise<PayoutAccessState> {
  const token = (await cookies()).get(PAYOUT_DEVICE_COOKIE)?.value;
  if (!token || token.length < 32) return { granted: false, reason: "NO_DEVICE" };
  const [device, user] = await Promise.all([
    prisma.trustedDevice.findUnique({ where: { tokenHash: hashToken(token) } }),
    prisma.user.findUnique({ where: { id: userId }, select: { email: true, passwordHash: true } })
  ]);
  if (!device || device.userId !== userId || device.purpose !== "PAYOUT_ACCESS" || !user) return { granted: false, reason: "NO_DEVICE" };
  if (device.revokedAt) return { granted: false, reason: "REVOKED" };
  if (device.expiresAt <= new Date()) return { granted: false, reason: "EXPIRED" };
  if ((user.email ?? "").toLowerCase() !== device.emailAtTrust.toLowerCase()) return { granted: false, reason: "EMAIL_CHANGED" };
  if (passwordFingerprint(user.passwordHash) !== device.passwordFingerprint) return { granted: false, reason: "PASSWORD_CHANGED" };
  if (Date.now() - device.lastUsedAt.getTime() > 10 * 60 * 1000) {
    await prisma.trustedDevice.update({ where: { id: device.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  }
  return { granted: true, deviceId: device.id };
}

export const payoutAccessReasonText: Record<Exclude<PayoutAccessState, { granted: true }>["reason"], string> = {
  NO_DEVICE: "Verify it's you to open Earnings and payout settings on this device.",
  EXPIRED: "Your verification on this device has expired. Verify again to continue.",
  EMAIL_CHANGED: "Your account email changed. Verify again to continue.",
  PASSWORD_CHANGED: "Your password changed. Verify again to continue.",
  REVOKED: "This device was removed from your trusted devices. Verify again to continue."
};

/** For API routes: null when allowed, otherwise the JSON error body + status. */
export async function requirePayoutAccess(userId: string) {
  const state = await checkPayoutAccess(userId);
  if (state.granted) return null;
  await logSecurityEvent("PAYOUT_ACCESS_REQUIRED", { userId, detail: `API blocked: ${state.reason}` });
  return { body: { error: payoutAccessReasonText[state.reason], code: "PAYOUT_OTP_REQUIRED" }, status: 403 } as const;
}

/**
 * After a verified OTP: trust this browser and set the cookie.
 * `viaJoinCode`: the account was created on /vendor/join a moment ago with an emailed code on this
 * browser, which is the same proof as the payout code; trusted for 30 minutes so the new seller can
 * add a bank account straight away. No "new device" alert for a brand-new account.
 */
export async function trustThisDevice(userId: string, remember: boolean, options: { viaJoinCode?: boolean } = {}) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, passwordHash: true } });
  const context = await currentRequestContext();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + (remember ? TRUSTED_DEVICE_DAYS * 24 * 60 * 60 * 1000 : SHORT_TRUST_MS));
  const jar = await cookies();
  const previous = jar.get(PAYOUT_DEVICE_COOKIE)?.value;
  if (previous) {
    await prisma.trustedDevice.updateMany({ where: { tokenHash: hashToken(previous), userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
  const device = await prisma.trustedDevice.create({
    data: {
      userId,
      purpose: "PAYOUT_ACCESS",
      tokenHash: hashToken(token),
      label: deviceLabel(context.userAgent),
      ip: context.ip,
      emailAtTrust: user.email ?? "",
      passwordFingerprint: passwordFingerprint(user.passwordHash),
      expiresAt
    },
    select: { id: true, label: true }
  });
  jar.set(PAYOUT_DEVICE_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt
  });
  await logSecurityEvent("TRUSTED_DEVICE_ADDED", { userId, context, detail: `${device.label ?? "Device"} · payout access · ${remember ? `${TRUSTED_DEVICE_DAYS} days` : "30 minutes"}${options.viaJoinCode ? " · vendor join email code" : ""}` });
  await logSecurityEvent("PAYOUT_ACCESS_GRANTED", { userId, context, detail: device.label });
  if (!options.viaJoinCode) sendSecurityAlert(userId, "New device opened your payout settings", `${device.label ?? "A device"} was verified to open Earnings & payout settings on your GramerBazaar account.`);
  return device;
}

/** Revoke one trusted device of this user. */
export async function revokeTrustedDevice(userId: string, deviceId: string) {
  const result = await prisma.trustedDevice.updateMany({ where: { id: deviceId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (result.count) await logSecurityEvent("TRUSTED_DEVICE_REVOKED", { userId, detail: deviceId });
  return result.count > 0;
}
