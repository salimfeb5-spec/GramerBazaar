"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { ageGroups, genders, googleCategories, type MerchantSettings } from "@/lib/google-merchant";
import { useI18n } from "@/components/I18nProvider";

type CategoryRow = { id: string; name: string; suggestion: string | null };

export function GoogleMerchantAdmin({ initial, categories }: { initial: MerchantSettings; categories: CategoryRow[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [settings, setSettings] = useState(initial);
  const [busy, setBusy] = useState<"save" | "refresh" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function call(method: "PATCH" | "POST", body: unknown, success: (result: Record<string, unknown>) => string, kind: "save" | "refresh") {
    setBusy(kind);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/merchant", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as Record<string, unknown>;
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Request failed.");
      setMessage(success(result));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed.");
    } finally {
      setBusy(null);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void call("PATCH", settings, () => "Settings saved. Run a refresh to re-validate products.", "save");
  }

  const setCategory = (id: string, value: string) => setSettings({ ...settings, categoryMap: { ...settings.categoryMap, [id]: value } });
  const setApparel = (id: string, field: "gender" | "ageGroup", value: string) => {
    const current = settings.apparelDefaults[id] ?? { gender: "", ageGroup: "" };
    setSettings({ ...settings, apparelDefaults: { ...settings.apparelDefaults, [id]: { ...current, [field]: value } } });
  };

  return <>
    <form className="form-card" onSubmit={save} aria-busy={busy === "save"}>
      <h2>{t("Merchant settings")}</h2>
      <div className="form-field"><label htmlFor="gmc-id">{t("Google Merchant ID")}</label><input id="gmc-id" inputMode="numeric" pattern="\d{5,15}" value={settings.merchantId} onChange={(event) => setSettings({ ...settings, merchantId: event.target.value })} placeholder={t("Digits only")} /></div>
      <div className="form-field"><label htmlFor="gmc-status">{t("Merchant account status")}</label>
        <select id="gmc-status" value={settings.accountStatus} onChange={(event) => setSettings({ ...settings, accountStatus: event.target.value as MerchantSettings["accountStatus"] })}>
          <option value="NOT_CONNECTED">{t("Not connected")}</option>
          <option value="PENDING_VERIFICATION">{t("Pending verification")}</option>
          <option value="ACTIVE">{t("Active")}</option>
          <option value="SUSPENDED">{t("Suspended")}</option>
        </select>
        <small>{t("Maintained manually; copy it from your Merchant Center account.")}</small>
      </div>
      <div className="form-field"><label htmlFor="gmc-brand">{t("Fallback brand")}</label><input id="gmc-brand" maxLength={70} value={settings.defaultBrand} onChange={(event) => setSettings({ ...settings, defaultBrand: event.target.value })} placeholder={t("Used only when a product has no brand and no vendor")} /></div>
      <div className="form-field"><label htmlFor="gmc-country">{t("Target country")}</label><input id="gmc-country" maxLength={2} required value={settings.targetCountry} onChange={(event) => setSettings({ ...settings, targetCountry: event.target.value.toUpperCase() })} /></div>
      <div className="form-field"><label htmlFor="gmc-currency">{t("Currency")}</label><input id="gmc-currency" maxLength={3} required value={settings.currency} onChange={(event) => setSettings({ ...settings, currency: event.target.value.toUpperCase() })} /></div>
      <label><input type="checkbox" checked={settings.feedEnabled} onChange={(event) => setSettings({ ...settings, feedEnabled: event.target.checked })} />{" "}{t("Feed enabled")}</label>

      <h2>{t("Category mapping")}</h2>
      <p>{t("Map each marketplace category to a Google product category. Unmapped categories still export but are flagged as warnings.")}</p>
      <datalist id="google-categories">{googleCategories.map((category) => <option key={category} value={category} />)}</datalist>
      {categories.map((category) => {
        const value = settings.categoryMap[category.id] ?? "";
        return <div className="form-field" key={category.id}>
          <label htmlFor={`map-${category.id}`}>{category.name} {value ? t("(mapped)") : t("(not mapped)")}</label>
          <input id={`map-${category.id}`} list="google-categories" maxLength={250} value={value} onChange={(event) => setCategory(category.id, event.target.value)} placeholder={category.suggestion ?? t("Google category ID or path")} />
          {!value && category.suggestion ? <button type="button" className="button secondary" onClick={() => setCategory(category.id, category.suggestion!)}>{t("Use suggestion:")}{" "}{category.suggestion}</button> : null}
        </div>;
      })}
      <h2>{t("Apparel defaults")}</h2>
      <p>{t("Optional gender and age group used when an apparel product (clothing, shoes) has none of its own. A product's own value always wins.")}</p>
      {categories.map((category) => {
        const current = settings.apparelDefaults[category.id] ?? { gender: "", ageGroup: "" };
        return <fieldset className="form-field" key={`apparel-${category.id}`}>
          <legend>{category.name}</legend>
          <label htmlFor={`gender-${category.id}`}>{t("Default gender")}</label>
          <select id={`gender-${category.id}`} value={current.gender} onChange={(event) => setApparel(category.id, "gender", event.target.value)}><option value="">{t("None")}</option>{genders.map((item) => <option key={item} value={item}>{item}</option>)}</select>
          <label htmlFor={`age-${category.id}`}>{t("Default age group")}</label>
          <select id={`age-${category.id}`} value={current.ageGroup} onChange={(event) => setApparel(category.id, "ageGroup", event.target.value)}><option value="">{t("None")}</option>{ageGroups.map((item) => <option key={item} value={item}>{item}</option>)}</select>
        </fieldset>;
      })}
      <button className="button primary" type="submit" disabled={busy !== null}>{busy === "save" ? t("Saving…") : t("Save settings")}</button>
      <button className="button secondary" type="button" disabled={busy !== null} onClick={() => void call("POST", { action: "refresh", restart: true }, (result) => result.status === "completed" ? `Refresh complete (${String(result.processed)} products checked).` : result.status === "partial" ? `Checked ${String(result.processed)} products; the rest continues on the next scheduled run.` : "A refresh is already running.", "refresh")}>{busy === "refresh" ? t("Refreshing…") : t("Refresh & validate now")}</button>
      <p role="status" aria-live="polite">{t(message)}</p>
      {error ? <p role="alert" className="field-error">{t(error)}</p> : null}
    </form>
  </>;
}
