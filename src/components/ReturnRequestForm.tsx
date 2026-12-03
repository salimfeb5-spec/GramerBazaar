"use client";

import { useState, type FormEvent } from "react";
import { useI18n } from "@/components/I18nProvider";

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
  const { t } = useI18n();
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
      setMessage(t("Request submitted. You can follow updates in Return Center."));
      formElement.reset();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not submit the request.");
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={submit} className="return-request-form">
    <input type="hidden" name="orderItemId" value={orderItemId} />
    <label>{t("Request type")}<select name="requestType" required defaultValue="RETURN">
        <option value="RETURN">{t("Return and refund")}</option>
        <option value="REPLACEMENT">{t("Replacement")}</option>
      </select>
    </label>
    <label>{t("Reason")}<select name="reason" required defaultValue="">
        <option value="" disabled>{t("Select a reason")}</option>
        {reasons.map(([value, label]) => <option value={value} key={value}>{t(label)}</option>)}
      </select>
    </label>
    <label>{t("Quantity")}<input name="quantity" type="number" min={1} max={Math.min(quantity, 20)} defaultValue={1} required />
    </label>
    <label>{t("Comments")}<textarea name="comments" maxLength={2000} rows={3} placeholder={t("Tell us what happened")} />
    </label>
    <label>{t("Photos or video (up to 5 files)")}<input name="evidence" type="file" accept="image/jpeg,image/png,image/webp,video/mp4" multiple />
    </label>
    <button className="button-primary" disabled={busy}>{busy ? t("Submitting…") : t("Submit request")}</button>
    {message && <p role="status">{t(message)}</p>}
  </form>;
}
