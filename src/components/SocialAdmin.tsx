"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { SocialSettings } from "@/lib/social-settings";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { useI18n } from "@/components/I18nProvider";
import type { Translate } from "@/lib/i18n/translate";

export type SocialAccountView = {
  id: string; platform: "FACEBOOK_PAGE" | "INSTAGRAM" | "X"; externalId: string; name: string; username: string | null;
  status: "ACTIVE" | "NEEDS_ATTENTION" | "REMOVED"; isEnabled: boolean; dailyLimit: number; lastCheckedAt: string | null; lastError: string | null;
};
export type SocialConnectionView = {
  status: "ACTIVE" | "EXPIRED" | "REVOKED"; scopes: string[]; tokenExpiresAt: string | null; lastCheckedAt: string | null;
  lastError: string | null; connectedBy: string; accounts: SocialAccountView[];
};

const when = (t: Translate, value: string | null) => value ? t.date(value, { dateStyle: "medium", timeStyle: "short" }) : t("Never");
const platformLabel = { FACEBOOK_PAGE: "Facebook Page", INSTAGRAM: "Instagram Business", X: "X (Twitter)" } as const;

async function send(url: string, method: string, body?: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data === "object" && data !== null && "error" in data ? String(data.error) : "The request failed.");
  return data;
}

export function SocialAdmin({ connection, settings, ready }: { connection: SocialConnectionView | null; settings: SocialSettings; ready: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [form, setForm] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function run(action: () => Promise<string>) {
    setBusy(true); setMessage(""); setError("");
    try {
      setMessage(await action());
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The request failed.");
    } finally { setBusy(false); }
  }

  return <>
    <section className="form-card">
      <h2>{t("Meta connection")}</h2>
      <p>{t("Platform-owned Facebook Page and Instagram Business accounts only. Vendor and affiliate accounts cannot be connected.")}</p>
      {!connection && <p>{t("No Meta account is connected.")}</p>}
      {connection && <>
        <p>{t("Status:")}{" "}<strong>{connection.status === "ACTIVE" ? t("Connected") : connection.status === "EXPIRED" ? t("Needs reconnecting") : t("Disconnected")}</strong>{" "}{t("· Connected by")}{" "}{connection.connectedBy}</p>
        <p>{t("Last health check:")}{" "}{when(t, connection.lastCheckedAt)}{" "}{t("· Token expiry:")}{" "}{connection.tokenExpiresAt ? when(t, connection.tokenExpiresAt) : t("Does not expire")}</p>
        {connection.lastError && <p className="notice" role="alert">{connection.lastError}</p>}
        <p>{t("Granted permissions:")}{" "}{connection.scopes.length ? connection.scopes.join(", ") : t("None reported")}</p>
      </>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {ready ? <a className="button" href="/api/admin/social/meta/connect">{connection ? t("Reconnect Meta") : t("Connect Meta")}</a> : <button className="button" disabled>{t("Connect Meta")}</button>}
        {connection && <button className="button-outline" disabled={busy} onClick={() => run(async () => { const result = await send("/api/admin/social/health", "POST") as { status?: string }; return `Health check finished: ${result.status ?? "done"}.`; })}>{t("Run health check")}</button>}
        {connection && <button className="button-outline" disabled={busy} onClick={() => { if (window.confirm(t("Disconnect Meta and delete the stored tokens?"))) void run(async () => { await send("/api/admin/social/connection", "DELETE"); return "Meta disconnected and tokens deleted."; }); }}>{t("Disconnect")}</button>}
      </div>
    </section>

    {connection && <section className="form-card">
      <h2>{t("Social accounts")}</h2>
      {connection.accounts.length === 0 && <p>{t("No Pages were found. Grant access to at least one Page when reconnecting.")}</p>}
      {connection.accounts.map((account) => <div key={account.id} style={{ borderTop: "1px solid #ddd", padding: "12px 0" }}>
        <strong>{account.name}</strong>{account.username ? ` (@${account.username})` : ""} · {t(platformLabel[account.platform])} · {account.status === "ACTIVE" ? t("Healthy") : t("Needs attention")}
        <div>{t("Last checked:")}{" "}{when(t, account.lastCheckedAt)}</div>
        {account.lastError && <div role="alert" className="notice">{account.lastError}</div>}
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <label><input type="checkbox" checked={account.isEnabled} disabled={busy || (account.status !== "ACTIVE" && !account.isEnabled)} onChange={(event) => run(async () => { await send("/api/admin/social/accounts", "PATCH", { accountId: account.id, isEnabled: event.target.checked }); return "Account updated."; })} />{" "}{t("Enabled for posting")}</label>
          <label>{t("Daily limit")}{" "}<input type="number" min={1} max={25} defaultValue={account.dailyLimit} style={{ width: 70 }} disabled={busy} onBlur={(event) => { const value = Number(event.target.value); if (value !== account.dailyLimit) void run(async () => { await send("/api/admin/social/accounts", "PATCH", { accountId: account.id, dailyLimit: value }); return "Daily limit saved."; }); }} /></label>
        </div>
      </div>)}
    </section>}

    <form className="form-card" onSubmit={(event) => { event.preventDefault(); void run(async () => { await send("/api/admin/social/settings", "PATCH", form); return "Social settings saved."; }); }}>
      <h2>{t("Social settings")}</h2>
      <p className="notice">{t("Publishing is not available yet. These settings take effect when posting is released.")}</p>
      <label><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} />{" "}{t("Social publishing enabled")}</label>
      <div className="form-field"><label htmlFor="social-daily">{t("Default maximum posts per account per day")}</label><input id="social-daily" type="number" min={1} max={25} required value={form.maxPostsPerDay} onChange={(event) => setForm({ ...form, maxPostsPerDay: Number(event.target.value) })} /></div>
      <p>{t("Price or sale price changes after approval block publishing until the post is re-approved. This rule is always on.")}</p>
      <button className="button" disabled={busy}>{busy ? t("Saving...") : t("Save settings")}</button>
    </form>
    {message && <p role="status">{t(message)}</p>}
    {error && <p role="alert" className="notice">{t(error)}</p>}
  </>;
}
