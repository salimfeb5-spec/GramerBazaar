"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

type Details = { name: string; description: string; addressLine: string; addressLine2: string; city: string; district: string; state: string; postalCode: string };

/** Master Admin: edit a store's name, description and address. The store URL stays the same. */
export function StoreDetailsForm({ vendorId, initial }: { vendorId: string; initial: Details }) {
  const { t } = useI18n();
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const set = (key: keyof Details) => (event: { currentTarget: { value: string } }) => { const value = event.currentTarget.value; setValues((current) => ({ ...current, [key]: value })); };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage(""); setError("");
    try {
      const response = await fetch(`/api/admin/stores/${vendorId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
      const body = await response.json().catch(() => ({})) as { error?: string; changed?: string[] };
      if (!response.ok) throw new Error(body.error ?? "Could not save the store.");
      setMessage(body.changed?.length ? t("Store details saved.") : t("Nothing changed."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? t(caught.message) : t("Could not save the store."));
    } finally { setBusy(false); }
  }

  return <form className="field-grid" onSubmit={save}>
    <label>{t("Store name")}<input required minLength={2} maxLength={80} value={values.name} onChange={set("name")} /></label>
    <label className="field-grid-full">{t("Description")}<textarea rows={4} maxLength={2000} value={values.description} onChange={set("description")} /></label>
    <label>{t("Address line 1")}<input maxLength={160} value={values.addressLine} onChange={set("addressLine")} /></label>
    <label>{t("Address line 2")}<input maxLength={160} value={values.addressLine2} onChange={set("addressLine2")} /></label>
    <label>{t("City / Upazila")}<input maxLength={80} value={values.city} onChange={set("city")} /></label>
    <label>{t("District")}<input maxLength={80} value={values.district} onChange={set("district")} /></label>
    <label>{t("Division")}<input maxLength={80} value={values.state} onChange={set("state")} /></label>
    <label>{t("Postal code")}<input maxLength={20} value={values.postalCode} onChange={set("postalCode")} /></label>
    <div className="field-grid-full" style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <button className="button-primary" type="submit" disabled={busy}>{busy ? t("Saving…") : t("Save store details")}</button>
      <small>{t("The store web address does not change.")}</small>
    </div>
    {message && <p role="status" className="form-success field-grid-full">{message}</p>}
    {error && <p role="alert" className="field-error-message field-grid-full">{error}</p>}
  </form>;
}
