"use client";

import { useState } from "react";
import { useI18n } from "@/components/I18nProvider";

export function MarketingPreferencesForm({ initialEnabled }: { initialEnabled: boolean }) {
  const { t } = useI18n();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/account/marketing-preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Could not update preferences.");
      setMessage(t("Marketing preferences saved."));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update preferences.");
    } finally { setBusy(false); }
  }
  return <section className="form-card">
    <label><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />{" "}{t("Receive marketing emails")}</label>
    <p>{t("Order confirmations, shipping updates, password resets and security notices are not affected by this setting.")}</p>
    {error && <p className="form-error" role="alert">{t(error)}</p>}
    {message && <p className="notice" role="status">{t(message)}</p>}
    <button className="button-primary" disabled={busy} onClick={save}>{busy ? t("Saving…") : t("Save preferences")}</button>
  </section>;
}
