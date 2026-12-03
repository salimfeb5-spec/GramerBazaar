"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

type Settings = { commissionRate: number; autoRelease: boolean; holdDays: number; minimumAmount: number };

export function PayoutSettingsForm({ settings }: { settings: Settings }) {
  const { t } = useI18n();
  const router = useRouter();
  const [autoRelease, setAutoRelease] = useState(settings.autoRelease);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (autoRelease && !settings.autoRelease && !window.confirm(t("Switch to Automatic Release (Auto Release ON)? Payouts that passed delivery, hold days and the return window with no open dispute will be sent by the daily job without an admin click."))) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/payout-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          commissionRate: Number(fields.get("commissionRate")),
          autoRelease,
          holdDays: Number(fields.get("holdDays")),
          minimumAmount: Number(fields.get("minimumAmount"))
        })
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Update failed.");
      setMessage(t("Payout settings saved."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We could not save the payout settings.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="form-card payout-settings-form" style={{ width: "100%", margin: 0 }} onSubmit={submit}>
    <h2>{t("Payout settings")}</h2>
    <div className="payout-settings-grid">
      <div className="form-field">
        <label htmlFor="commissionRate">{t("Commission %")}</label>
        <input id="commissionRate" name="commissionRate" type="number" min="0" max="50" step="0.1" defaultValue={settings.commissionRate} required />
        <small>{t("Kept by GramerBazaar. Applies to new orders; existing orders keep their recorded commission.")}</small>
      </div>
      <div className="form-field">
        <label htmlFor="holdDays">{t("Payout hold days")}</label>
        <input id="holdDays" name="holdDays" type="number" min="0" max="90" step="1" defaultValue={settings.holdDays} required />
        <small>{t("Minimum days after payment before release, in addition to delivery confirmation and the return window.")}</small>
      </div>
      <div className="form-field">
        <label htmlFor="minimumAmount">{t("Minimum payout amount ($)")}</label>
        <input id="minimumAmount" name="minimumAmount" type="number" min="0" step="0.01" defaultValue={settings.minimumAmount} required />
        <small>{t("Auto release waits until a vendor’s releasable total reaches this. Manual release asks for confirmation below it.")}</small>
      </div>
      <fieldset className="form-field">
        <legend>{t("Payout Mode")}</legend>
        <label><input type="radio" name="releaseMode" checked={!autoRelease} onChange={() => setAutoRelease(false)} />{" "}{t("Manual Release (admin clicks “Release Payment”)")}</label>
        <label><input type="radio" name="releaseMode" checked={autoRelease} onChange={() => setAutoRelease(true)} />{" "}{t("Automatic Release (daily job sends eligible payouts)")}</label>
        <small>{t("Auto Release:")}{" "}<strong>{autoRelease ? t("ON") : t("OFF")}</strong>{t(". Automatic release only pays orders that are delivered, past the hold days and return window, with no open dispute.")}</small>
      </fieldset>
    </div>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {message && <p role="status" className="notice">{t(message)}</p>}
    <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Save payout settings")}</button>
  </form>;
}
