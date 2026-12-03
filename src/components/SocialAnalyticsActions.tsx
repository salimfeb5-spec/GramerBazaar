"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function RefreshInsightsButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function refresh() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/social/analytics/insights", { method: "POST" });
      const data = await response.json().catch(() => ({})) as { error?: string; status?: string; collected?: number; failed?: number; skippedMissingPermission?: number };
      if (!response.ok) setMessage(data.error ?? "Refresh failed.");
      else if (data.status === "LOCKED") setMessage("A refresh is already running.");
      else setMessage(`Updated ${data.collected ?? 0} post(s)${data.failed ? `, ${data.failed} failed` : ""}${data.skippedMissingPermission ? `, ${data.skippedMissingPermission} skipped (reconnect Meta to grant insights permissions)` : ""}.`);
      router.refresh();
    } catch { setMessage("Refresh failed."); } finally { setBusy(false); }
  }
  return <span><button className="button-outline" disabled={busy} onClick={() => void refresh()}>{busy ? "Refreshing..." : "Refresh insights"}</button> {message && <span role="status">{message}</span>}</span>;
}

export function SpendEditor({ campaignId, spend }: { campaignId: string; spend: number }) {
  const router = useRouter();
  const [value, setValue] = useState(String(spend));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) { setError("Enter 0 or more."); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/admin/social/campaigns/${campaignId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spend: amount }) });
      if (!response.ok) setError("Could not save.");
      router.refresh();
    } catch { setError("Could not save."); } finally { setBusy(false); }
  }
  return <span>
    <input type="number" min="0" step="0.01" aria-label="Campaign spend in BDT" value={value} onChange={(event) => setValue(event.target.value)} style={{ width: 90 }} />
    <button className="button-outline" disabled={busy} onClick={() => void save()}>Save</button>
    {error && <span role="alert"> {error}</span>}
  </span>;
}
