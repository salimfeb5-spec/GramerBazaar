"use client";

import { FormEvent, useState } from "react";
import { type MarketingSettings } from "@/lib/marketing-settings";
import { useI18n } from "@/components/I18nProvider";

const campaignLabels = {
  browse: "Browse abandonment",
  recommendations: "Product recommendations",
  backInStock: "Back in stock",
  priceDrop: "Price drop",
  winBack: "Win-back"
} as const;

export function MarketingSettingsForm({ initial }: { initial: MarketingSettings }) {
  const { t } = useI18n();
  const [settings, setSettings] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/marketing", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings)
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Could not save settings.");
      setMessage(t("Settings saved. Automation remains unavailable."));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save settings.");
    } finally { setBusy(false); }
  }

  return <form className="form-card" onSubmit={submit}>
    <p className="notice">{t("The cart-reminder processor is implemented, but campaign activation remains unavailable until automation is fully verified. These settings do not send emails.")}</p>
    <p>{t("Automation: unavailable")}</p>
    <div className="form-field"><label htmlFor="marketing-day">{t("Maximum emails per rolling 24 hours")}</label><input id="marketing-day" type="number" min={1} max={1} required value={settings.maxPerDay} onChange={(event) => setSettings({ ...settings, maxPerDay: Number(event.target.value) })} /></div>
    <div className="form-field"><label htmlFor="marketing-week">{t("Maximum emails per rolling 7 days")}</label><input id="marketing-week" type="number" min={1} max={5} required value={settings.maxPerWeek} onChange={(event) => setSettings({ ...settings, maxPerWeek: Number(event.target.value) })} /></div>
    <fieldset className="form-field">
      <legend>{t("Abandoned cart")}</legend>
      <label><input type="checkbox" checked={settings.abandonedCart.enabled} onChange={(event) => setSettings({ ...settings, abandonedCart: { ...settings.abandonedCart, enabled: event.target.checked } })} />{" "}{t("Enabled")}</label>
      <label>{t("First reminder after inactivity (hours)")}<input type="number" min={1} max={8760} required value={settings.abandonedCart.firstHours} onChange={(event) => setSettings({ ...settings, abandonedCart: { ...settings.abandonedCart, firstHours: Number(event.target.value) } })} /></label>
      <label>{t("Second reminder after inactivity (hours)")}<input type="number" min={2} max={8760} required value={settings.abandonedCart.secondHours} onChange={(event) => setSettings({ ...settings, abandonedCart: { ...settings.abandonedCart, secondHours: Number(event.target.value) } })} /></label>
      <label>{t("Third reminder after inactivity (hours)")}<input type="number" min={3} max={8760} required value={settings.abandonedCart.thirdHours} onChange={(event) => setSettings({ ...settings, abandonedCart: { ...settings.abandonedCart, thirdHours: Number(event.target.value) } })} /></label>
      <small>{t("Default: 24 hours, 7 days (168) and 14 days (336).")}</small>
    </fieldset>
    {(Object.keys(campaignLabels) as Array<keyof typeof campaignLabels>).map((key) => <fieldset className="form-field" key={key}>
      <legend>{t(campaignLabels[key])}</legend>
      <label><input type="checkbox" checked={settings[key].enabled} onChange={(event) => setSettings({ ...settings, [key]: { ...settings[key], enabled: event.target.checked } })} />{" "}{t("Enabled")}</label>
      <label>{key === "backInStock" || key === "priceDrop" ? t("Delay after change") : t("Interval")}{" "}{t("(hours)")}<input type="number" min={key === "backInStock" || key === "priceDrop" ? 0 : 1} max={8760} required value={settings[key].delayHours} onChange={(event) => setSettings({ ...settings, [key]: { ...settings[key], delayHours: Number(event.target.value) } })} /></label>
    </fieldset>)}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {message && <p role="status" className="notice">{t(message)}</p>}
    <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Save settings")}</button>
  </form>;
}
