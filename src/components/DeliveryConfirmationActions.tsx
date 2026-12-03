"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

const reasons = [
  ["PACKAGE_NOT_RECEIVED", "Package not received"],
  ["WRONG_ADDRESS", "Wrong address"],
  ["DAMAGED_PACKAGE", "Damaged package"],
  ["MISSING_PACKAGE", "Missing package"],
  ["OTHER", "Other"]
];

export function DeliveryConfirmationActions({ orderId, disputeOpen, allowAccept }: { orderId: string; disputeOpen: boolean; allowAccept: boolean }) {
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
    <p><strong>Delivery was confirmed for your order.</strong><br />If there is a delivery problem, report it within 48 hours.</p>
    {!disputeOpen ? <>
      {allowAccept && <button className="button-primary" disabled={busy} onClick={() => void submit("accept")}>Order received</button>}
      <form onSubmit={report}>
        <label>Report a delivery problem
          <select name="reason" required defaultValue="">
            <option value="" disabled>Select a reason</option>
            {reasons.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        <label>Details<textarea name="details" maxLength={2000} rows={3} /></label>
        <button className="button-outline" disabled={busy}>Report problem</button>
      </form>
    </> : <p role="status">A delivery issue is under review. Vendor payout is paused.</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </section>;
}
