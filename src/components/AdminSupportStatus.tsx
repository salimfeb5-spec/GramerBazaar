"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { supportStatuses, statusLabel } from "@/lib/support-categories";
import { useI18n } from "@/components/I18nProvider";

export function AdminSupportStatus({ ticketId, status }: { ticketId: string; status: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function update(next: string) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/support/${ticketId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: next }) });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Could not update status.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update status.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="support-filters">
    <label>{t("Status")}<select value={status} disabled={busy} onChange={(event) => void update(event.target.value)}>{supportStatuses.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select></label>
    <button className="button-outline" type="button" disabled={busy || status === "RESOLVED"} onClick={() => void update("RESOLVED")}>{t("Mark resolved")}</button>
    <button className="button-outline" type="button" disabled={busy || status === "CLOSED"} onClick={() => { if (window.confirm(t("Close this ticket?"))) void update("CLOSED"); }}>{t("Close ticket")}</button>
    {error && <span role="alert" className="field-error">{t(error)}</span>}
  </div>;
}
