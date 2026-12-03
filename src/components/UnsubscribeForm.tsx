"use client";

import { useState } from "react";
import { useI18n } from "@/components/I18nProvider";

export function UnsubscribeForm({ token }: { token: string }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function unsubscribe() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/marketing/unsubscribe?token=${encodeURIComponent(token)}`, { method: "POST" });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Could not unsubscribe.");
      setMessage(t("You have unsubscribed from marketing emails. Transactional emails are not affected."));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not unsubscribe.");
    } finally { setBusy(false); }
  }
  return <section className="form-card">
    {message ? <p className="notice" role="status">{t(message)}</p> : <button className="button-primary" disabled={busy || !token} onClick={unsubscribe}>{busy ? t("Updating…") : t("Unsubscribe from marketing emails")}</button>}
    {error && <p className="form-error" role="alert">{t(error)}</p>}
    <p>{t("You can change this preference later from your account.")}</p>
  </section>;
}
