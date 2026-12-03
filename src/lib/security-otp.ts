/**
 * Email one-time codes (6 digits, 10 minutes, 5 attempts, single use). Only an HMAC of the code is
 * stored. Used for payout-area access and to verify a vendor's secondary notification email.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getAuthSecret } from "@/lib/auth-secret";
import { sendSecurityCodeEmail } from "@/lib/account-email";
import { logSecurityEvent } from "@/lib/security-audit";

export type OtpPurpose = "PAYOUT_ACCESS" | "SECONDARY_EMAIL";

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_MAX_PER_HOUR = 6;

const purposeText: Record<OtpPurpose, string> = {
  PAYOUT_ACCESS: "open Earnings & Payout settings",
  SECONDARY_EMAIL: "confirm this address for order notifications"
};

export class OtpError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

function hashCode(otpId: string, code: string) {
  const secret = getAuthSecret();
  if (!secret) throw new OtpError("Security codes are unavailable: AUTH_SECRET is not configured.", 503, "NOT_CONFIGURED");
  return createHmac("sha256", secret).update(`${otpId}:${code}`).digest("hex");
}

export function maskEmail(email: string) {
  const [name, domain] = email.split("@");
  if (!domain) return email;
  return `${name.slice(0, 2)}${"•".repeat(Math.max(1, name.length - 2))}@${domain}`;
}

/** Create and email a new code. Earlier unused codes for the same purpose stop working. */
export async function sendOtp(userId: string, purpose: OtpPurpose, target: string) {
  const now = Date.now();
  const recent = await prisma.securityOtp.findMany({
    where: { userId, purpose, createdAt: { gt: new Date(now - 60 * 60 * 1000) } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true }
  });
  if (recent[0] && now - recent[0].createdAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
    const wait = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - recent[0].createdAt.getTime())) / 1000);
    throw new OtpError(`Please wait ${wait} seconds before requesting another code.`, 429, "COOLDOWN");
  }
  if (recent.length >= OTP_MAX_PER_HOUR) throw new OtpError("Too many codes requested. Try again in an hour.", 429, "HOURLY_LIMIT");

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const otp = await prisma.$transaction(async (transaction) => {
    await transaction.securityOtp.updateMany({ where: { userId, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
    const created = await transaction.securityOtp.create({
      data: { userId, purpose, target, codeHash: "pending", expiresAt: new Date(now + OTP_TTL_MS) },
      select: { id: true }
    });
    await transaction.securityOtp.update({ where: { id: created.id }, data: { codeHash: hashCode(created.id, code) } });
    return created;
  });
  try {
    await sendSecurityCodeEmail(target, code, purposeText[purpose], OTP_TTL_MS / 60000);
  } catch (error) {
    await prisma.securityOtp.update({ where: { id: otp.id }, data: { consumedAt: new Date() } });
    console.error("Security code email failed.", { userId, purpose, error });
    throw new OtpError("We could not send the code. Email delivery is unavailable; please try again later.", 503, "EMAIL_FAILED");
  }
  await logSecurityEvent("OTP_SENT", { userId, detail: `${purpose} → ${maskEmail(target)}` });
  return { expiresAt: new Date(now + OTP_TTL_MS), sentTo: maskEmail(target) };
}

/** Check a code. Returns the target email it was sent to. Wrong codes count toward the attempt limit. */
export async function verifyOtp(userId: string, purpose: OtpPurpose, code: string) {
  if (!/^\d{6}$/.test(code)) throw new OtpError("Enter the 6-digit code from the email.", 400, "INVALID_FORMAT");
  const otp = await prisma.securityOtp.findFirst({
    where: { userId, purpose, consumedAt: null },
    orderBy: { createdAt: "desc" }
  });
  if (!otp || otp.expiresAt <= new Date()) {
    await logSecurityEvent("OTP_FAILED", { userId, detail: `${purpose}: no active code (expired or not requested)` });
    throw new OtpError("This code has expired. Request a new code.", 400, "EXPIRED");
  }
  if (otp.attempts >= OTP_MAX_ATTEMPTS) {
    throw new OtpError("Too many wrong codes. Request a new code.", 429, "LOCKED");
  }
  const expected = Buffer.from(otp.codeHash, "hex");
  const actual = Buffer.from(hashCode(otp.id, code), "hex");
  const matches = expected.length === actual.length && timingSafeEqual(expected, actual);
  if (!matches) {
    const updated = await prisma.securityOtp.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } }, select: { attempts: true } });
    const locked = updated.attempts >= OTP_MAX_ATTEMPTS;
    await logSecurityEvent(locked ? "OTP_LOCKED" : "OTP_FAILED", { userId, detail: `${purpose}: wrong code (attempt ${updated.attempts})` });
    throw new OtpError(locked ? "Too many wrong codes. Request a new code." : `Incorrect code. ${OTP_MAX_ATTEMPTS - updated.attempts} attempt(s) left.`, locked ? 429 : 400, locked ? "LOCKED" : "WRONG_CODE");
  }
  const consumed = await prisma.securityOtp.updateMany({ where: { id: otp.id, consumedAt: null }, data: { consumedAt: new Date() } });
  if (consumed.count !== 1) throw new OtpError("This code was already used. Request a new code.", 400, "USED");
  await logSecurityEvent("OTP_VERIFIED", { userId, detail: `${purpose} (${maskEmail(otp.target)})` });
  return { target: otp.target };
}
