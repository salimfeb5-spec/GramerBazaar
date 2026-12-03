import "server-only";
import { cookies } from "next/headers";
import { LOCALE_COOKIE, normalizeLocale, type Locale } from "@/lib/i18n/config";
import { createTranslator } from "@/lib/i18n/translate";

/** Visitor's storefront language from the gb_lang cookie (Bengali by default). */
export async function getLocale(): Promise<Locale> {
  try {
    return normalizeLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  } catch {
    return normalizeLocale(undefined);
  }
}

/** Translator for server components: `const t = await getT(); t("Add to bag")`. */
export async function getT() {
  return createTranslator(await getLocale());
}
