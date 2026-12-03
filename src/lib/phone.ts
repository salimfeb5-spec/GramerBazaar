import { z } from "zod";
import { MARKET_COUNTRY } from "@/lib/market";

/**
 * Bangladeshi mobile numbers: 11 digits starting 01 and an operator digit 3–9
 * (e.g. 017XXXXXXXX), written locally ("01712-345678") or internationally ("+880 1712 345678").
 * Stored in E.164 form: +8801XXXXXXXXX.
 */
const BD_MOBILE = /^01[3-9]\d{8}$/;

export const BD_PHONE_PLACEHOLDER = "01XXXXXXXXX";
export const BD_PHONE_MESSAGE = "Enter a valid Bangladeshi mobile number, for example 01712345678.";

function digitsOnly(value: string) {
  return value.replace(/[\s().-]/g, "");
}

/** Local 11-digit form (01XXXXXXXXX) or null when the value is not a Bangladeshi mobile number. */
export function bdMobileLocal(value: string): string | null {
  let digits = digitsOnly(value.trim());
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("880")) digits = `0${digits.slice(3)}`;
  if (/^1[3-9]\d{8}$/.test(digits)) digits = `0${digits}`;
  return BD_MOBILE.test(digits) ? digits : null;
}

export function isValidBdMobile(value: string) {
  return bdMobileLocal(value) !== null;
}

/** +8801XXXXXXXXX for a valid Bangladeshi mobile number; other input is returned trimmed. */
export function normalizeBdMobile(value: string) {
  const local = bdMobileLocal(value);
  return local ? `+880${local.slice(1)}` : value.trim();
}

/** Display form: 01712-345678. */
export function formatBdMobile(value: string | null | undefined) {
  if (!value) return "";
  const local = bdMobileLocal(value);
  return local ? `${local.slice(0, 5)}-${local.slice(5)}` : value;
}

function checkedPhone(optional: boolean) {
  const base = z.string().trim().max(30);
  return MARKET_COUNTRY === "BD"
    ? base.refine((value) => (optional && !value) || isValidBdMobile(value), BD_PHONE_MESSAGE).transform((value) => (value ? normalizeBdMobile(value) : value))
    : base.refine((value) => (optional && !value) || (value.length >= 7 && /^[0-9+().\-\s]+$/.test(value)), "Enter a valid phone number.");
}

/**
 * Zod schema for a required phone field. In the Bangladesh market the number must be a
 * Bangladeshi mobile and is saved as +8801XXXXXXXXX; elsewhere the original 7–30 character rule applies.
 */
export function phoneSchema() {
  return checkedPhone(false);
}

/** Same as phoneSchema, but the field may be left out or empty. */
export function optionalPhoneSchema() {
  return checkedPhone(true).optional();
}
