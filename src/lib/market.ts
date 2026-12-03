/**
 * GramerBazaar market settings: Bangladesh by default.
 *
 * Everything that used to be hard-coded for the United States (currency, number/date locale,
 * default country, time zone, phone prefix) reads from here, so the marketplace can be tuned
 * with NEXT_PUBLIC_MARKET_* variables without touching feature code. NEXT_PUBLIC_ values are
 * inlined at build time and are safe in both server and client components.
 */
function pick(value: string | undefined, fallback: string) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

/** ISO 4217 code used for product prices, orders and payment providers (upper case). */
export const MARKET_CURRENCY = pick(process.env.NEXT_PUBLIC_MARKET_CURRENCY, "BDT").toUpperCase();
/** BCP 47 locale for number and date formatting. */
export const MARKET_LOCALE = pick(process.env.NEXT_PUBLIC_MARKET_LOCALE, "en-BD");
/** ISO 3166-1 alpha-2 country used as the default for addresses, shipping and vendors. */
export const MARKET_COUNTRY = pick(process.env.NEXT_PUBLIC_MARKET_COUNTRY, "BD").toUpperCase();
export const MARKET_COUNTRY_NAME = MARKET_COUNTRY === "BD" ? "Bangladesh" : MARKET_COUNTRY;
/** IANA time zone used for admin and email timestamps. */
export const MARKET_TIMEZONE = pick(process.env.NEXT_PUBLIC_MARKET_TIMEZONE, "Asia/Dhaka");
/** Short label shown after formatted times, e.g. "BST" (Bangladesh Standard Time). */
export const MARKET_TIMEZONE_LABEL = MARKET_TIMEZONE === "Asia/Dhaka" ? "BST" : MARKET_TIMEZONE;
/** International dialling prefix for the default country. */
export const MARKET_PHONE_PREFIX = MARKET_COUNTRY === "BD" ? "+880" : "";
/** Open Graph locale, e.g. "en_BD". */
export const MARKET_OG_LOCALE = MARKET_LOCALE.replace("-", "_");

/** Currency code in the lower-case form Stripe expects. */
export const stripeCurrency = () => MARKET_CURRENCY.toLowerCase();

/** Format a date/time in the market time zone, e.g. "2 Dec 2026, 6:21 pm". */
export function formatMarketDateTime(value: Date | string | null | undefined, options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }) {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  return date.toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE, ...options });
}
