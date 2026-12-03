"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { projectAffiliateDistribution } from "@/lib/affiliate-projection";
import { formatCurrency } from "@/lib/currency";
import { useI18n } from "@/components/I18nProvider";

export function VendorAffiliateSettings({ initialEnabled, initialPercent }: {
  initialEnabled: boolean;
  initialPercent: number;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [percent, setPercent] = useState(String(initialPercent));
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const rate = Number(percent);
  const basisPoints = Math.round(rate * 100);
  const validRate = percent.trim() !== "" && Number.isFinite(rate) && rate >= 0 && rate <= 100 && Math.abs(rate * 100 - basisPoints) < 1e-8;
  const projection = validRate ? projectAffiliateDistribution(100000, 5000, enabled ? basisPoints : 0) : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/vendor/affiliate-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled, commissionPercent: Number(percent) })
      });
      const body: { error?: string } = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not save affiliate settings.");
      setMessage(t("Affiliate settings saved."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save affiliate settings.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="form-card" style={{ maxWidth: 580, margin: "24px 0" }} onSubmit={submit}>
    <h2>{t("Affiliate program")}</h2>
    <p className="notice">{t("Opted-in sellers can appear in the affiliate link creator. Qualifying new Stripe orders accrue affiliate earnings; approved earnings are paid to affiliates after the delivery hold.")}</p>
    <label><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />{" "}{t("Enable affiliate program")}</label>
    <div className="form-field">
      <label htmlFor="affiliate-commission">{t("Affiliate commission (% of product sale)")}</label>
      <input id="affiliate-commission" type="number" min="0" max="100" step="0.01" value={percent}
        onChange={(event) => setPercent(event.target.value)} required />
    </div>
    {enabled && <p className="notice">{t("Affiliate commissions reduce your proceeds by the selected percentage on qualifying attributed Stripe sales. The marketplace retains its existing commission.")}</p>}
    {projection && <div>
      <h3>{t("Illustrative ৳1,000 sale")}</h3>
      <p>{t("Vendor proceeds:")}{" "}{t.money(projection.vendorCents / 100)}{" "}{t("· Affiliate commission:")}{" "}{t.money(projection.affiliateCents / 100)}{" "}{t("· Marketplace commission:")}{" "}{t.money(projection.marketplaceCents / 100)}</p>
      <p>{t("This example assumes a 5% marketplace fee. Actual existing listing fees may differ; affiliate commission is deducted from your proceeds on attributed orders.")}</p>
      {projection.vendorCents < 0 && <p role="alert" className="form-error">{t("This rate exceeds the proceeds available in this example. Commission accounting must prevent negative vendor proceeds.")}</p>}
    </div>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {message && <p role="status" className="notice">{t(message)}</p>}
    <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Save affiliate settings")}</button>
  </form>;
}
