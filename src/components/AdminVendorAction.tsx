"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

export function AdminVendorAction({ vendorId, approved }: { vendorId: string; approved: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  async function update() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/vendors/${vendorId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved: !approved })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Update failed.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }
  return <div><button className={approved ? "button-outline" : "button-primary"} disabled={busy} onClick={update}>{busy ? "Updating…" : approved ? "Revoke approval" : "Approve seller"}</button>{error && <p role="alert" className="form-error">{error}</p>}</div>;
}

/**
 * Mark a vendor's PayPal account as verified (after confirming the email belongs to a PayPal account
 * the vendor owns). Verified vendors get PayPal, Venmo and Pay Later checkout on their products.
 */
export function AdminVendorPayPalVerification({ vendorId, verified, paypalEmail }: { vendorId: string; verified: boolean; paypalEmail: string }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  async function update() {
    const question = verified
      ? `Remove PayPal verification for ${paypalEmail}? PayPal, Venmo and Pay Later will be hidden for this seller's products.`
      : `Confirm ${paypalEmail} is a PayPal account owned by this seller? PayPal, Venmo and Pay Later will be offered for their products.`;
    if (!window.confirm(question)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/vendors/${vendorId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paypalVerified: !verified })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Update failed.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }
  return <div><button className={verified ? "button-outline" : "button-primary"} disabled={busy} onClick={update}>{busy ? "Updating…" : verified ? "Revoke PayPal verification" : "Verify PayPal account"}</button>{error && <p role="alert" className="form-error">{error}</p>}</div>;
}

/**
 * Earnings access: show or hide the vendor's Earnings tab. Hidden vendors cannot see earnings,
 * payouts, Stripe settings or PayPal/Venmo payout settings (pages, direct URLs and APIs).
 */
export function AdminVendorEarningsAccess({ vendorId, vendorName, hidden }: { vendorId: string; vendorName: string; hidden: boolean }) {
  const { t } = useI18n();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  async function update(hide: boolean) {
    if (hide === hidden) return;
    const question = hide
      ? `Hide the Earnings tab for ${vendorName}? They will not be able to see earnings, payouts, Stripe or PayPal/Venmo payout settings. Payouts keep running.`
      : `Restore the Earnings tab for ${vendorName}?`;
    if (!window.confirm(question)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/vendors/${vendorId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hideEarningsTab: hide })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Update failed.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }
  const name = `earnings-access-${vendorId}`;
  return <fieldset className="admin-earnings-access" disabled={busy} style={{ border: "1px solid var(--line, #d9e2ec)", borderRadius: 10, padding: "10px 14px", margin: "8px 0" }}>
    <legend style={{ fontWeight: 700, padding: "0 6px" }}>{t("Earnings Access")}</legend>
    <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 36 }}>
      <input type="radio" name={name} checked={!hidden} onChange={() => update(false)} />{" "}{t("Show Earnings Tab")}</label>
    <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 36 }}>
      <input type="radio" name={name} checked={hidden} onChange={() => update(true)} />{" "}{t("Hide Earnings Tab")}</label>
    {busy && <p className="form-hint" aria-live="polite">{t("Saving…")}</p>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
  </fieldset>;
}
