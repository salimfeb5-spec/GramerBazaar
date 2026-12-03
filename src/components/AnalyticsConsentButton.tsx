"use client";
import { useI18n } from "@/components/I18nProvider";

export function AnalyticsConsentButton() {
  const { t } = useI18n();
  return <button type="button" className="button-outline" onClick={() => window.dispatchEvent(new Event("gramerbazaar-analytics-settings"))}>{t("Manage analytics consent")}</button>;
}
