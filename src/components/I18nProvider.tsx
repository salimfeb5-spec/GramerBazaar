"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, LOCALE_TAGS, type Locale } from "@/lib/i18n/config";
import { createTranslator, type Translate } from "@/lib/i18n/translate";

type I18nContextValue = { locale: Locale; t: Translate; setLocale: (locale: Locale) => void };

// Outside the provider (isolated component tests) components render in English, the source language.
const I18nContext = createContext<I18nContextValue>({ locale: "en", t: createTranslator("en"), setLocale: () => undefined });

export function I18nProvider({ initialLocale, children }: { initialLocale: Locale; children: React.ReactNode }) {
  const router = useRouter();
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE}; samesite=lax`;
    try { localStorage.setItem(LOCALE_COOKIE, next); } catch { /* storage unavailable: the cookie still remembers */ }
    document.documentElement.lang = LOCALE_TAGS[next];
    // Signed-in accounts also keep the choice for emails and other devices (ignored when signed out).
    void fetch("/api/account/language", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ language: next }) }).catch(() => undefined);
    // Re-render server components in the new language.
    router.refresh();
  }, [router]);
  const value = useMemo(() => ({ locale, t: createTranslator(locale), setLocale }), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Current language, translator and setter for client components. */
export function useI18n() {
  return useContext(I18nContext);
}
