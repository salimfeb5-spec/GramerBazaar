"use client";

import { useEffect } from "react";
import { useI18n } from "@/components/I18nProvider";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  useEffect(() => {
    console.error("Page could not be loaded.", error);
  }, [error]);

  return <main className="subpage">
    <div className="empty-state" role="alert">
      <h1>{t("We couldn't load this page.")}</h1>
      <p>{t("Check your connection and try again. If the problem continues, please try later.")}</p>
      <button className="button-primary" type="button" onClick={reset}>{t("Try again")}</button>
    </div>
  </main>;
}
