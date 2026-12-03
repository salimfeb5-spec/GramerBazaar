"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { supportStatuses, statusLabel } from "@/lib/support-categories";
import { useI18n } from "@/components/I18nProvider";

export function SupportReplyForm({ ticketId, admin = false, currentStatus }: { ticketId: string; admin?: boolean; currentStatus?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError("");
    if (!String(data.get("body") ?? "").trim()) return setFieldError(t("Reply message is required"));
    setFieldError("");
    setBusy(true);
    try {
      const response = await fetch(`/api/support/${ticketId}/messages`, { method: "POST", body: data });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Could not send reply.");
      form.reset();
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send reply.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="form-card support-form" onSubmit={submit} noValidate>
    {error && <div role="alert" className="form-error">{t(error)}</div>}
    <div className="form-field"><label htmlFor="reply-body">{admin ? t("Reply to customer") : t("Add a reply")}</label>
      <textarea id="reply-body" name="body" rows={5} maxLength={5000} className={fieldError ? "field-invalid" : undefined} aria-invalid={fieldError ? true : undefined} />
      {fieldError && <small className="field-error" role="alert">{fieldError}</small>}</div>
    {admin && <div className="form-field"><label htmlFor="reply-status">{t("Set status after reply")}</label>
      <select id="reply-status" name="status" defaultValue={currentStatus === "NEW" ? "WAITING_CUSTOMER" : (currentStatus ?? "WAITING_CUSTOMER")}>{supportStatuses.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}</select></div>}
    <div className="form-field"><label htmlFor="reply-attachment">{t("Attachment (optional)")}</label><input id="reply-attachment" name="attachment" type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,.txt" /></div>
    <button className="button-primary" disabled={busy}>{busy ? t("Sending…") : t("Send reply")}</button>
  </form>;
}
