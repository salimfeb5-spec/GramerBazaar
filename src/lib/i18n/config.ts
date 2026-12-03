/**
 * GramerBazaar storefront languages. Bengali is the default; English is available from the
 * language toggle in the header. The choice is remembered in a cookie (read by the server so pages
 * render in the right language) and mirrored to localStorage.
 */
export const LOCALES = ["bn", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "bn";
export const LOCALE_COOKIE = "gb_lang";
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export const LOCALE_LABELS: Record<Locale, string> = { bn: "বাংলা", en: "English" };
/** BCP 47 tag for <html lang> and number/date formatting in each language. */
export const LOCALE_TAGS: Record<Locale, string> = { bn: "bn-BD", en: "en-BD" };

export function normalizeLocale(value: string | null | undefined): Locale {
  return value === "en" || value === "bn" ? value : DEFAULT_LOCALE;
}
