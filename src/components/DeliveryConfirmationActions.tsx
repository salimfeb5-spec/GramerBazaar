"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

const reasons = [
  ["PACKAGE_NOT_RECEIVED", "Package not received"],
  ["WRONG_ADDRESS", "Wrong address"],
  ["DAMAGED_PACKAGE", "Damaged package"],
  ["MISSING_PACKAGE", "Missing package"],
  ["OTHER", "Other"]
];

export function DeliveryConfirmationActions({ orderId, disputeOpen, allowAccept }: { orderId: string; disputeOpen: boolean; allowAccept: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(action: "accept" | "report", fields?: Record<string, string>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/orders/${orderId}/delivery`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...fields })
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not update delivery status.");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update delivery status.");
    } finally {
      setBusy(false);
    }
  }

  function report(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const reason = fields.get("reason");
    const details = fields.get("details");
    if (typeof reason === "string") void submit("report", { reason, details: typeof details === "string" ? details : "" });
  }

  return <section className="delivery-confirmation">
    <p><strong>{t("Delivery was confirmed for your order.")}</strong><br />{t("If there is a delivery problem, report it within 48 hours.")}</p>
    {!disputeOpen ? <>
      {allowAccept && <button className="button-primary" disabled={busy} onClick={() => void submit("accept")}>{t("Order received")}</button>}
      <form onSubmit={report}>
        <label>{t("Report a delivery problem")}<select name="reason" required defaultValue="">
            <option value="" disabled>{t("Select a reason")}</option>
            {reasons.map(([value, label]) => <option value={value} key={value}>{t(label)}</option>)}
          </select>
        </label>
        <label>{t("Details")}<textarea name="details" maxLength={2000} rows={3} /></label>
        <button className="button-outline" disabled={busy}>{t("Report problem")}</button>
      </form>
    </> : <p role="status">{t("A delivery issue is under review. Vendor payout is paused.")}</p>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
  </section>;
}
