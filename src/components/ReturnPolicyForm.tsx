"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { ReturnRefundPolicy } from "@/lib/return-policy";
import { useI18n } from "@/components/I18nProvider";

export function ReturnPolicyForm({ policy }: { policy: ReturnRefundPolicy }) {
  const { t } = useI18n();
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/return-policy", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerFaultRefundPercent: Number(form.get("customerFaultRefundPercent")),
          vendorHandlingFeePercent: Number(form.get("vendorHandlingFeePercent")),
          marketplaceProcessingFeePercent: Number(form.get("marketplaceProcessingFeePercent"))
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not update return policy.");
      setMessage(t("Return refund policy saved."));
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update return policy.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="form-card" style={{ maxWidth: 580, margin: "20px 0" }} onSubmit={submit}>
    <h2>{t("Customer-fault return allocation")}</h2>
    <p className="subpage-lead">{t("The three percentages must total 100%. Vendor-fault returns remain eligible for a full product refund. Refunds reverse the original vendor and marketplace shares proportionally; the retained percentages below are legacy settings and do not determine that allocation.")}</p>
    <div className="form-field"><label htmlFor="customerFaultRefundPercent">{t("Customer refund (%)")}</label><input id="customerFaultRefundPercent" name="customerFaultRefundPercent" type="number" min="0" max="100" step="0.1" defaultValue={policy.customerFaultRefundPercent} required /></div>
    <div className="form-field"><label htmlFor="vendorHandlingFeePercent">{t("Vendor handling retained (%)")}</label><input id="vendorHandlingFeePercent" name="vendorHandlingFeePercent" type="number" min="0" max="100" step="0.1" defaultValue={policy.vendorHandlingFeePercent} required /></div>
    <div className="form-field"><label htmlFor="marketplaceProcessingFeePercent">{t("Marketplace processing retained (%)")}</label><input id="marketplaceProcessingFeePercent" name="marketplaceProcessingFeePercent" type="number" min="0" max="100" step="0.1" defaultValue={policy.marketplaceProcessingFeePercent} required /></div>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {message && <p role="status" className="notice">{t(message)}</p>}
    <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Save return policy")}</button>
  </form>;
}
