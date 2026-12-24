"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

async function post(body: unknown) {
  const response = await fetch("/api/admin/marketing/email-reminders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({})) as { error?: string; sent?: string };
  if (!response.ok) throw new Error(data.error ?? "The request failed.");
  return data;
}

/** Master Admin: customer / vendor reminder switches and "Send test to me". */
export function EmailReminderControls({ customerEnabled, vendorEnabled, canEdit }: { customerEnabled: boolean; vendorEnabled: boolean; canEdit: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [settings, setSettings] = useState({ customerEnabled, vendorEnabled });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function run(action: () => Promise<string>) {
    setBusy(true); setMessage(""); setError("");
    try { setMessage(await action()); router.refresh(); } catch (caught) { setError(caught instanceof Error ? t(caught.message) : t("The request failed.")); } finally { setBusy(false); }
  }
  const toggle = (key: "customerEnabled" | "vendorEnabled") => run(async () => {
    const next = { ...settings, [key]: !settings[key] };
    await post({ action: "settings", ...next });
    setSettings(next);
    return t("Saved.");
  });
  const test = (audience: "CUSTOMER" | "VENDOR") => run(async () => { const data = await post({ action: "test", audience }); return t("Test email sent to {email}.", { email: data.sent ?? "" }); });

  const row = (key: "customerEnabled" | "vendorEnabled", label: string, audience: "CUSTOMER" | "VENDOR") => <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", padding: "10px 0", borderBottom: "1px solid var(--line, #e5e7eb)" }}>
    <label style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 600 }}>
      <input type="checkbox" role="switch" checked={settings[key]} disabled={!canEdit || busy} onChange={() => void toggle(key)} aria-label={label} />
      {label}: {settings[key] ? t("ON") : t("OFF")}
    </label>
    {canEdit && <button type="button" className="button-outline" disabled={busy} onClick={() => void test(audience)}>{t("Send test to me")}</button>}
  </div>;

  return <section className="form-card">
    <h2>{t("Switches")}</h2>
    {row("customerEnabled", t("Customer reminders"), "CUSTOMER")}
    {row("vendorEnabled", t("Vendor reminders"), "VENDOR")}
    {!canEdit && <p><small>{t("Only the Master Admin can change email reminders.")}</small></p>}
    {message && <p role="status" className="form-success">{message}</p>}
    {error && <p role="alert" className="field-error-message">{error}</p>}
  </section>;
}
