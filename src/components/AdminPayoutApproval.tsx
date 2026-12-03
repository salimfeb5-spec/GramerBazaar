"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

type Props = {
  payoutId: string;
  /**
   * Payout rail for this order. STRIPE → Stripe Connect transfer (default for every order);
   * PAYPAL / VENMO → PayPal Payouts (vendor chose PayPal and the customer paid with PayPal/Venmo).
   */
  method?: "STRIPE" | "PAYPAL" | "VENMO";
  destination?: string | null;
};

function errorFrom(body: unknown, fallback: string) {
  return typeof body === "object" && body !== null && "error" in body ? String(body.error) : fallback;
}

export function AdminPayoutApproval({ payoutId, method = "STRIPE", destination = null }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reference, setReference] = useState("");
  const [showManual, setShowManual] = useState(false);
  const paypalRail = method === "PAYPAL" || method === "VENMO";
  const providerName = method === "VENMO" ? "Venmo" : method === "PAYPAL" ? "PayPal" : "Stripe";

  async function approve(overrideMinimum = false) {
    const target = paypalRail
      ? `sent with PayPal Payouts to the vendor's ${providerName} account ${destination ?? ""}`.trim()
      : "transferred to the vendor's Stripe Connect account";
    if (!overrideMinimum && !window.confirm(`Release this payment? The vendor earnings are ${target} now.`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/payouts/${encodeURIComponent(payoutId)}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(overrideMinimum ? { overrideMinimum: true } : {})
      });
      const body: unknown = await response.json().catch(() => null);
      const record = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
      if (record.code === "BELOW_MINIMUM") {
        setBusy(false);
        if (window.confirm(`${String(record.error)} Release anyway?`)) await approve(true);
        return;
      }
      if (!response.ok) throw new Error(errorFrom(body, "Payout release failed."));
      if (record.pending === true) setNotice(`Sent to ${providerName}. It is marked paid once PayPal confirms the payout.`);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Payout release failed.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function recordManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!window.confirm(`Confirm you already sent this payout with ${providerName} to ${destination ?? "the vendor"}?`)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/payouts/${encodeURIComponent(payoutId)}/manual`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payoutTransactionId: reference })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(body, "Payout could not be recorded."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Payout could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  return <div style={{ display: "grid", gap: 6, maxWidth: 420 }}>
    {paypalRail && <p style={{ margin: 0 }}>{t("Paid via")}{" "}{providerName} → <strong>{destination ?? t("vendor has no PayPal / Venmo account on file")}</strong></p>}
    <button className="button-primary" type="button" disabled={busy || !destination} onClick={() => void approve()}>{busy ? t("Releasing…") : t("Release Payment")}</button>
    {paypalRail && <button className="button-link" type="button" onClick={() => setShowManual((open) => !open)} disabled={busy}>
      {showManual ? t("Hide manual entry") : t("Sent it outside PayPal Payouts? Record manually")}
    </button>}
    {paypalRail && showManual && <form onSubmit={recordManual} style={{ display: "grid", gap: 6 }}>
      <label htmlFor={`ref-${payoutId}`}>{providerName}{" "}{t("transaction ID")}</label>
      <input id={`ref-${payoutId}`} value={reference} onChange={(event) => setReference(event.target.value.trim())} required minLength={6} maxLength={64} pattern="[A-Za-z0-9\-]+" disabled={!destination} />
      <button className="button-outline" type="submit" disabled={busy || !destination}>{busy ? t("Recording…") : `Record ${providerName} payout`}</button>
    </form>}
    {notice && <p role="status">{t(notice)}</p>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
  </div>;
}
