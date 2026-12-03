"use client";

import { Languages } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { LOCALES, LOCALE_LABELS } from "@/lib/i18n/config";

/** Visible বাংলা / English switch. The choice is remembered for future visits. */
export function LanguageToggle() {
  const { locale, setLocale, t } = useI18n();
  return (
    <div className="language-toggle" role="group" aria-label={t("Language")}>
      <Languages size={15} aria-hidden="true" />
      {LOCALES.map((option) => (
        <button
          key={option}
          type="button"
          lang={option}
          className={option === locale ? "is-active" : undefined}
          aria-pressed={option === locale}
          onClick={() => { if (option !== locale) setLocale(option); }}
        >
          {t(LOCALE_LABELS[option])}
        </button>
      ))}
    </div>
  );
}
