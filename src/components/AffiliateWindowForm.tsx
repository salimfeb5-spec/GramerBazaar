"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

/** Admin → Affiliates: how many days after a click an order still credits the affiliate (1–90). */
export function AffiliateWindowForm({ initialDays }: { initialDays: number }) {
  const { t } = useI18n();
  const router = useRouter();
  const [days, setDays] = useState(String(initialDays));
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const response = await fetch("/api/admin/affiliate-attribution", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ windowDays: Number(days) })
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : "Could not save.");
      }
      setStatus({ ok: true, text: `Saved. New affiliate clicks count for ${Number(days)} days.` });
      router.refresh();
    } catch (caught) {
      setStatus({ ok: false, text: caught instanceof Error ? caught.message : "Could not save." });
    } finally {
      setBusy(false);
    }
  }

  return <form className="portal-card" onSubmit={(event) => void save(event)} style={{ display: "grid", gap: 8, maxWidth: 520 }}>
    <h2>{t("Attribution window")}</h2>
    <label htmlFor="affiliate-window">{t("Days after a click that an order still credits the affiliate")}</label>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <input id="affiliate-window" type="number" min={1} max={90} step={1} required value={days} onChange={(event) => setDays(event.target.value)} style={{ width: 110 }} />
      <button className="button-primary" type="submit" disabled={busy}>{busy ? t("Saving…") : t("Save")}</button>
    </div>
    <small>{t("Applies to new clicks. Existing click cookies keep the window they were given.")}</small>
    {status && <p className={status.ok ? "form-success" : "form-error"} role={status.ok ? "status" : "alert"}>{status.text}</p>}
  </form>;
}
