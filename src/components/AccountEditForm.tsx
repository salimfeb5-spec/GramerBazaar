"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useI18n } from "@/components/I18nProvider";

type Values = { firstName: string; lastName: string; phone: string; addressLine: string; addressLine2: string; city: string; state: string; postalCode: string };

export function AccountEditForm({ id, initial }: { id: string; initial: Values }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    const data = new FormData(event.currentTarget);
    const body: Record<string, string> = {};
    for (const key of Object.keys(initial) as Array<keyof Values>) {
      const value = String(data.get(key) ?? "").trim();
      if (value !== initial[key]) body[key] = value;
    }
    if (!Object.keys(body).length) { setBusy(false); setMessage(t("No changes.")); return; }
    try {
      const response = await fetch(`/api/admin/database/accounts/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(result.error ?? "Update failed.");
      setMessage(result.message ?? "Saved.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }

  const field = (name: keyof Values, label: string, extra: { maxLength?: number; pattern?: string } = {}) =>
    <label>{t(label)}<input name={name} defaultValue={initial[name]} {...extra} /></label>;

  return <form id="edit" className="profile-form account-edit" onSubmit={submit}>
    <h2>{t("Edit profile")}</h2>
    {field("firstName", "First name", { maxLength: 60 })}
    {field("lastName", "Last name", { maxLength: 60 })}
    {field("phone", "Phone", { maxLength: 30 })}
    {field("addressLine", "Address", { maxLength: 200 })}
    {field("addressLine2", "Address line 2", { maxLength: 200 })}
    {field("city", "City", { maxLength: 80 })}
    {field("state", "State", { maxLength: 40 })}
    {field("postalCode", "ZIP code", { maxLength: 10, pattern: "\\d{5}(-\\d{4})?" })}
    <small>{t("Email is the login identity and is not editable here.")}</small>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {message && <p role="status">{t(message)}</p>}
    <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Save changes")}</button>
  </form>;
}
