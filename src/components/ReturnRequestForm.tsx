"use client";

import { useState, type FormEvent } from "react";

const reasons = [
  ["SIZE_PROBLEM", "Size problem"],
  ["WRONG_COLOR", "Wrong color"],
  ["DISCOLORATION", "Discoloration"],
  ["DAMAGED_ITEM", "Damaged item"],
  ["BROKEN_ITEM", "Broken item"],
  ["MISSING_PARTS", "Missing parts"],
  ["DEFECTIVE_PRODUCT", "Defective product"],
  ["RECEIVED_WRONG_ITEM", "Received wrong item"],
  ["NOT_AS_DESCRIBED", "Not as described"],
  ["ARRIVED_LATE", "Arrived late"],
  ["CHANGED_MIND", "Changed my mind"],
  ["NO_LONGER_NEEDED", "No longer needed"],
  ["OTHER", "Other"]
];

export function ReturnRequestForm({ orderId, orderItemId, quantity }: {
  orderId: string;
  orderItemId: string;
  quantity: number;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const response = await fetch(`/api/orders/${orderId}/returns`, { method: "POST", body: form });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not submit the request.");
      setMessage("Request submitted. You can follow updates in Return Center.");
      formElement.reset();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not submit the request.");
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={submit} className="return-request-form">
    <input type="hidden" name="orderItemId" value={orderItemId} />
    <label>Request type
      <select name="requestType" required defaultValue="RETURN">
        <option value="RETURN">Return and refund</option>
        <option value="REPLACEMENT">Replacement</option>
      </select>
    </label>
    <label>Reason
      <select name="reason" required defaultValue="">
        <option value="" disabled>Select a reason</option>
        {reasons.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select>
    </label>
    <label>Quantity
      <input name="quantity" type="number" min={1} max={Math.min(quantity, 20)} defaultValue={1} required />
    </label>
    <label>Comments
      <textarea name="comments" maxLength={2000} rows={3} placeholder="Tell us what happened" />
    </label>
    <label>Photos or video (up to 5 files)
      <input name="evidence" type="file" accept="image/jpeg,image/png,image/webp,video/mp4" multiple />
    </label>
    <button className="button-primary" disabled={busy}>{busy ? "Submitting…" : "Submit request"}</button>
    {message && <p role="status">{message}</p>}
  </form>;
}
