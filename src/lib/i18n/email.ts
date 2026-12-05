import { DEFAULT_LOCALE, LOCALE_TAGS, normalizeLocale, type Locale } from "@/lib/i18n/config";
import { createTranslator, type Translate } from "@/lib/i18n/translate";

/**
 * Language for an email: the recipient account's saved language (from the language toggle),
 * matched on the sign-in email or a notification email. Unknown recipients get Bengali.
 */
export async function emailLocaleFor(to: string | string[] | null | undefined): Promise<Locale> {
  const first = (Array.isArray(to) ? to[0] : to)?.trim();
  if (!first) return DEFAULT_LOCALE;
  try {
    // Loaded lazily so modules that only build emails do not open a database client on import.
    const { prisma } = await import("@/lib/prisma");
    const insensitive = { equals: first, mode: "insensitive" as const };
    const user = await prisma.user.findFirst({
      where: { OR: [{ email: insensitive }, { secondaryNotificationEmail: insensitive }, { vendor: { secondaryNotificationEmail: insensitive } }] },
      select: { languagePreference: true }
    });
    return normalizeLocale(user?.languagePreference);
  } catch {
    return DEFAULT_LOCALE;
  }
}

export async function emailTranslator(to: string | string[] | null | undefined): Promise<Translate> {
  return createTranslator(await emailLocaleFor(to));
}

/** <html lang> and font stack for an email in this language (Bengali needs a Bengali-capable font). */
export function emailLang(t: Translate) {
  return LOCALE_TAGS[t.locale];
}
export function emailFont(t: Translate) {
  return t.locale === "bn" ? "'Li Ador Noirrit','Noto Sans Bengali','Kalpurush',Arial,Helvetica,sans-serif" : "Arial,Helvetica,sans-serif";
}
