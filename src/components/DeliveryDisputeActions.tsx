"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

export function DeliveryDisputeActions({ disputeId, status, failedReversal = false }: { disputeId: string; status: string; failedReversal?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");

  async function resolve(action: "approveDelivery" | "approveRefund" | "rejectClaim" | "carrierLoss" | "manualSettlement" | "closeCase" | "reopen" | "manualReview" | "retryRefundReversal") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/delivery-disputes/${disputeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(reason.trim() ? { reason: reason.trim() } : {}) })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not update delivery dispute.");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update delivery dispute.");
    } finally {
      setBusy(false);
    }
  }

  const active = ["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW"].includes(status);
  const resolved = ["DELIVERY_CONFIRMED", "CLAIM_REJECTED", "SETTLED", "CLOSED", "RESOLVED_DELIVERED", "RESOLVED_REFUNDED"].includes(status);
  return <div className="return-action-buttons">
    {failedReversal && <button className="button-outline" disabled={busy} onClick={() => void resolve("retryRefundReversal")}>{t("Retry failed Stripe transfer reversal")}</button>}
    {active && <>
      <button className="button-primary" disabled={busy} onClick={() => void resolve("approveDelivery")}>{t("Approve delivery")}</button>
      <button className="button-outline" disabled={busy} onClick={() => void resolve("rejectClaim")}>{t("Reject customer claim")}</button>
      <button className="button-primary" disabled={busy} onClick={() => void resolve("approveRefund")}>{t("Approve full refund")}</button>
      <button className="button-outline" disabled={busy} onClick={() => void resolve("carrierLoss")}>{t("Carrier loss & refund")}</button>
      <button className="button-outline" disabled={busy || !reason.trim()} onClick={() => void resolve("manualSettlement")}>{t("Record manual settlement")}</button>
      <button className="button-outline" disabled={busy} onClick={() => void resolve("manualReview")}>{t("Keep payout on hold")}</button>
    </>}
    {resolved && <>
      {status !== "CLOSED" && <button className="button-outline" disabled={busy || !reason.trim()} onClick={() => void resolve("closeCase")}>{t("Close case")}</button>}
      <button className="button-outline" disabled={busy || !reason.trim()} onClick={() => void resolve("reopen")}>{t("Reopen case")}</button>
    </>}
    {(active || resolved) && <label>{t("Resolution / reopen reason")}<textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={5} maxLength={1000} />
    </label>}
    {error && <span role="alert" className="form-error">{t(error)}</span>}
  </div>;
}
