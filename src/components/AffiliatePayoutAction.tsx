"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Action = "retry" | "resolve" | "pay" | "release-hold";

export function AffiliatePayoutAction({ action, label, payoutId, affiliateId, confirm }: {
  action: Action;
  label: string;
  payoutId?: string;
  affiliateId?: string;
  confirm: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function run() {
    if (!window.confirm(confirm)) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/affiliate-payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, payoutId, affiliateId })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Action failed.");
      const status = typeof body === "object" && body !== null && "status" in body ? String(body.status) : "done";
      setMessage(`Result: ${status}`);
      router.refresh();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Action failed.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return <span>
    <button className="button-outline" type="button" disabled={busy} onClick={run}>{busy ? "Working…" : label}</button>
    {message && <span role="status" className="muted"> {message}</span>}
  </span>;
}
