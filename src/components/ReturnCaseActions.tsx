"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

type CaseAction = "message" | "returnTracking" | "review" | "approve" | "reject" |
  "requestInformation" | "markReceived" | "refund" | "prepareReplacement" |
  "shipReplacement" | "markReplacementDelivered" | "retryTransferReversal" | "reopen";

export function ReturnCaseActions({ caseId, role, status, requestType, transferReversalFailed = false }: {
  caseId: string;
  role: "CUSTOMER" | "VENDOR" | "ADMIN";
  status: string;
  requestType: "RETURN" | "REPLACEMENT";
  transferReversalFailed?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState("");
  const [text, setText] = useState("");
  const [reopenReason, setReopenReason] = useState("");

  async function run(action: CaseAction, fields: Record<string, string> = {}) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/returns/${caseId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...fields })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "The case could not be updated.");
      setText("");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The case could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (text.trim()) void run("message", { body: text.trim() });
  }

  const customerCanTrack = role === "CUSTOMER" && requestType === "RETURN" && status === "RETURN_APPROVED";
  const vendorActions = role !== "CUSTOMER" && !status.endsWith("_CLOSED") && !status.endsWith("_REJECTED") && status !== "REFUNDED";
  const caseOpen = !status.endsWith("_CLOSED") && !status.endsWith("_REJECTED") && status !== "REFUNDED";
  const reviewable = ["RETURN_REQUESTED", "RETURN_REVIEWING", "REPLACEMENT_REQUESTED", "REPLACEMENT_REVIEWING"].includes(status);
  const resolved = status.endsWith("_CLOSED") || status.endsWith("_REJECTED") || status === "REFUNDED";
  return <div className="return-case-actions">
    {customerCanTrack && <form onSubmit={(event) => {
      event.preventDefault();
      const value = new FormData(event.currentTarget).get("trackingNumber");
      if (typeof value === "string") void run("returnTracking", { trackingNumber: value });
    }}>
      <label>{t("Return tracking number")}<input name="trackingNumber" required minLength={3} maxLength={100} /></label>
      <button className="button-outline" disabled={busy}>{t("Add tracking")}</button>
    </form>}
    {role === "ADMIN" && transferReversalFailed && <button className="button-outline" disabled={busy} onClick={() => void run("retryTransferReversal")}>{t("Retry Stripe payout reversal")}</button>}
    {role === "ADMIN" && resolved && <form onSubmit={(event) => {
      event.preventDefault();
      if (reopenReason.trim()) void run("reopen", { reason: reopenReason.trim() });
    }}>
      <label>{t("Reason for reopening")}<textarea value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} minLength={5} maxLength={1000} required />
      </label>
      <button className="button-outline" disabled={busy || reopenReason.trim().length < 5}>{t("Reopen case")}</button>
    </form>}
    {vendorActions && <>
      {reviewable && <div className="return-action-buttons">
        <button className="button-outline" disabled={busy} onClick={() => void run("review")}>{t("Review")}</button>
        <button className="button-primary" disabled={busy} onClick={() => void run("approve")}>{t("Approve")}</button>
        <button className="button-outline" disabled={busy} onClick={() => void run("reject")}>{t("Reject")}</button>
        <button className="button-outline" disabled={busy || !text.trim()} onClick={() => void run("requestInformation", { body: text.trim() })}>{t("Request more information")}</button>
      </div>}
      {status === "RETURN_SHIPPED" && requestType === "RETURN" &&
        <button className="button-primary" disabled={busy} onClick={() => void run("markReceived")}>{t("Mark received & issue full refund")}</button>}
      {status === "RETURN_RECEIVED" && requestType === "RETURN" && <form onSubmit={(event) => {
        event.preventDefault();
        if (amount) void run("refund", { amount: String(Number(amount)) });
      }}>
        <label>{t("Refund amount")}<input type="number" min="0.01" step="0.01" required value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
        <button className="button-primary" disabled={busy}>{t("Issue refund")}</button>
      </form>}
      {requestType === "REPLACEMENT" && ["REPLACEMENT_APPROVED", "REPLACEMENT_PREPARING"].includes(status) &&
        <button className="button-outline" disabled={busy} onClick={() => void run("prepareReplacement")}>{t("Prepare replacement")}</button>}
      {requestType === "REPLACEMENT" && ["REPLACEMENT_APPROVED", "REPLACEMENT_PREPARING"].includes(status) &&
        <form onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("trackingNumber");
          if (typeof value === "string") void run("shipReplacement", { trackingNumber: value });
        }}>
          <label>{t("Replacement tracking number")}<input name="trackingNumber" required minLength={3} maxLength={100} /></label>
          <button className="button-primary" disabled={busy}>{t("Send replacement")}</button>
        </form>}
      {status === "REPLACEMENT_SHIPPED" && <button className="button-outline" disabled={busy} onClick={() => void run("markReplacementDelivered")}>{t("Mark delivered")}</button>}
    </>}
    {caseOpen && <form onSubmit={submitMessage}>
      <label>{t("Send a case message")}<textarea value={text} onChange={(event) => setText(event.target.value)} maxLength={2000} required />
      </label>
      <button className="button-outline" disabled={busy || !text.trim()}>{t("Send message")}</button>
    </form>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
  </div>;
}
