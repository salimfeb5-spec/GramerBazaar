import { bn } from "@/lib/i18n/bn";
import { LOCALE_TAGS, type Locale } from "@/lib/i18n/config";
import { formatCurrency } from "@/lib/currency";
import { MARKET_CURRENCY, MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";

export type TranslateVars = Record<string, string | number>;

/**
 * Translator. Call it with English text: t("Add to bag"), t("{count} items", { count: 3 }).
 * Translations are keyed by the English text, so English is always the fallback.
 * It also formats numbers, money and dates in the visitor's language (Bengali digits in Bengali).
 */
export type Translate = ((text: string, vars?: TranslateVars) => string) & {
  locale: Locale;
  /** Number with grouping, e.g. 1,250 → ১,২৫০ in Bengali. */
  num: (value: number | string | null | undefined, options?: Intl.NumberFormatOptions) => string;
  /** Money, e.g. ৳1,250.00 → ৳১,২৫০.০০ in Bengali. */
  money: (amount: number, currency?: string) => string;
  /** Date/time in Bangladesh time, with Bengali month names and digits in Bengali. */
  date: (value: Date | string | number | null | undefined, options?: Intl.DateTimeFormatOptions) => string;
  /** Swap Latin digits for Bengali ones (Bengali only): "Page 2" → "Page ২". */
  digits: (value: string | number | null | undefined) => string;
  /** Enum value shown to people (e.g. order status). Uses "status.<VALUE>" entries, else `fallback`. */
  status: (value: string | null | undefined, fallback?: string) => string;
};

const BENGALI_DIGITS = "০১২৩৪৫৬৭৮৯";

export function toBengaliDigits(value: string) {
  return value.replace(/[0-9]/g, (digit) => BENGALI_DIGITS[Number(digit)]);
}

function fill(text: string, vars: TranslateVars | undefined, digits: (value: string) => string) {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (!(name in vars)) return match;
    const value = vars[name];
    return typeof value === "number" || /^[\d.,:%+-]+$/.test(String(value)) ? digits(String(value)) : String(value);
  });
}

// Dictionary keys with {placeholders} also translate runtime text, e.g. a stored notice
// "Order GB-1042 shipped." matches the key "Order {orderNumber} shipped.".
type Pattern = { regex: RegExp; names: string[]; template: string };
let patterns: Pattern[] | null = null;
function patternList() {
  if (patterns) return patterns;
  patterns = [];
  for (const [key, template] of Object.entries(bn)) {
    if (!/\{\w+\}/.test(key)) continue;
    const names: string[] = [];
    const source = key.split(/(\{\w+\})/).map((part) => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1];
      if (name) { names.push(name); return "(.+?)"; }
      return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }).join("");
    patterns.push({ regex: new RegExp(`^${source}$`, "s"), names, template });
  }
  return patterns;
}
const misses = new Set<string>();
function lookupBn(text: string, depth = 0): string | undefined {
  const exact = bn[text];
  if (exact !== undefined) return exact;
  if (misses.has(text) || text.length > 400 || !/[A-Za-z]/.test(text)) return undefined;
  const trimmed = text.trim();
  if (trimmed !== text && bn[trimmed] !== undefined) return text.replace(trimmed, bn[trimmed]);
  for (const pattern of patternList()) {
    const match = pattern.regex.exec(text);
    if (!match) continue;
    const vars: TranslateVars = {};
    // Captured parts may be translatable phrases themselves ("{subject} - GramerBazaar").
    pattern.names.forEach((name, index) => { const part = match[index + 1]; vars[name] = (depth < 2 ? lookupBn(part, depth + 1) : undefined) ?? part; });
    return fill(pattern.template, vars, toBengaliDigits);
  }
  if (misses.size < 5000) misses.add(text);
  return undefined;
}

const numberFormats = new Map<string, Intl.NumberFormat>();
function formatNumber(value: number, options?: Intl.NumberFormatOptions) {
  const key = JSON.stringify(options ?? {});
  let format = numberFormats.get(key);
  if (!format) { format = new Intl.NumberFormat(MARKET_LOCALE, options); numberFormats.set(key, format); }
  return format.format(value);
}

function formatDate(locale: Locale, value: Date | string | number | null | undefined, options?: Intl.DateTimeFormatOptions) {
  if (value === null || value === undefined || value === "") return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const resolved = options ?? { dateStyle: "medium" };
  if (locale === "bn") return toBengaliDigits(date.toLocaleString(LOCALE_TAGS.bn, { timeZone: MARKET_TIMEZONE, ...resolved }));
  return date.toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE, ...resolved });
}

const translators = new Map<Locale, Translate>();

export function createTranslator(locale: Locale): Translate {
  const cached = translators.get(locale);
  if (cached) return cached;
  const bengali = locale === "bn";
  const digits = (value: string | number | null | undefined) => {
    if (value === null || value === undefined) return "";
    return bengali ? toBengaliDigits(String(value)) : String(value);
  };
  const t = ((text: string, vars?: TranslateVars) => {
    if (typeof text !== "string") return text;
    if (!bengali) return fill(text, vars, String);
    return fill(lookupBn(text) ?? text, vars, toBengaliDigits);
  }) as Translate;
  t.locale = locale;
  t.digits = digits;
  t.num = (value, options) => {
    if (value === null || value === undefined || value === "") return "";
    const number = typeof value === "number" ? value : Number(value);
    return digits(Number.isFinite(number) ? formatNumber(number, options) : String(value));
  };
  t.money = (amount, currency = MARKET_CURRENCY) => digits(formatCurrency(amount, currency));
  t.date = (value, options) => formatDate(locale, value, options);
  t.status = (value, fallback) => {
    if (!value) return fallback ?? "";
    const shown = fallback ?? value.replaceAll("_", " ");
    if (!bengali) return shown;
    return bn[`status.${value}`] ?? lookupBn(shown) ?? shown;
  };
  translators.set(locale, t);
  return t;
}
