"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

export function CommissionForm({ rate }: { rate: number }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/commission", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rate: Number(new FormData(event.currentTarget).get("rate")) })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Update failed.");
      setMessage(t("Marketplace commission updated."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We could not update the commission.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="form-card" style={{ width: "100%", margin: 0 }} onSubmit={submit}>
    <h2>{t("Marketplace commission")}</h2>
    <p className="subpage-lead">{t("Applied to vendor product subtotals for new payments. Existing orders retain their recorded fee.")}</p>
    <div className="form-field"><label htmlFor="rate">{t("Commission rate (%)")}</label><input id="rate" name="rate" type="number" min="0" max="50" step="0.1" defaultValue={rate} required /></div>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {message && <p role="status" className="notice">{t(message)}</p>}
    <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Save commission")}</button>
  </form>;
}
