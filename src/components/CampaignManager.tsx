"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

export type CampaignRow = {
  id: string; name: string; channel: string; audience: string; frequency: string; subject: string; enabled: boolean;
  nextRunAt: string | null; lastRunAt: string | null; emailsSent: number; pushSent: number; failed: number; running: boolean;
};

type Option = { value: string; label: string };

function errorFrom(body: unknown, fallback: string) {
  return typeof body === "object" && body !== null && "error" in body ? String(body.error) : fallback;
}

/** Create / schedule / send / pause email and push campaigns. */
export function CampaignManager({ campaigns, audiences, defaultChannel, channels, pushReady, emailReady }: { campaigns: CampaignRow[]; audiences: Option[]; defaultChannel: "EMAIL" | "PUSH"; channels: Option[]; pushReady: boolean; emailReady: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [channel, setChannel] = useState<string>(defaultChannel);

  async function call(method: "POST" | "PATCH" | "DELETE", body: unknown) {
    const response = await fetch("/api/admin/marketing/campaigns", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new Error(errorFrom(json, "Request failed."));
    return json;
  }

  async function act(key: string, run: () => Promise<unknown>, done: string) {
    setBusy(key); setError(""); setNotice("");
    try {
      const result = await run();
      setNotice(typeof result === "object" && result !== null && "done" in result && result.done === false ? "Sending in progress — click “Send now” again to continue the next batch (the daily job also continues it)." : done);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed.");
    } finally {
      setBusy("");
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const startAt = String(form.get("startAt") ?? "");
    const payload = {
      name: String(form.get("name") ?? ""), channel, audience: String(form.get("audience") ?? ""), frequency: String(form.get("frequency") ?? "ONCE"),
      subject: String(form.get("subject") ?? ""), body: String(form.get("body") ?? ""),
      ...(form.get("ctaLabel") ? { ctaLabel: String(form.get("ctaLabel")) } : {}),
      ...(form.get("ctaUrl") ? { ctaUrl: String(form.get("ctaUrl")) } : {}),
      ...(startAt ? { startAt: new Date(startAt).toISOString() } : {})
    };
    const target = event.currentTarget;
    await act("create", async () => { await call("POST", payload); target.reset(); }, "Campaign saved. It sends at its start time (the daily marketing job), or use “Send now”.");
  }

  const isPush = channel === "PUSH";
  return <div style={{ display: "grid", gap: 16 }}>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {notice && !error && <p role="status" className="notice">{t(notice)}</p>}
    <section className="portal-card" style={{ overflowX: "auto" }}>
      <h2>{t("Campaigns")}</h2>
      <table style={{ width: "100%", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}><th>{t("Name")}</th><th>{t("Channel")}</th><th>{t("Audience")}</th><th>{t("Schedule")}</th><th>{t("Next send")}</th><th>{t("Last sent")}</th><th>{t("Delivered")}</th><th>{t("Status")}</th><th>{t("Actions")}</th></tr></thead>
        <tbody>{campaigns.map((row) => <tr key={row.id} style={{ borderTop: "1px solid #e2e8e4", verticalAlign: "top" }}>
          <td><strong>{row.name}</strong><br /><small>{row.subject}</small></td>
          <td>{row.channel}</td><td>{audiences.find((option) => option.value === row.audience)?.label ?? row.audience}</td><td>{row.frequency}</td>
          <td>{row.nextRunAt ? t.date((new Date(row.nextRunAt)), { dateStyle: "short", timeStyle: "medium" }) : "—"}</td><td>{row.lastRunAt ? t.date((new Date(row.lastRunAt)), { dateStyle: "short", timeStyle: "medium" }) : "—"}</td>
          <td>{t.num(row.emailsSent)}{" "}{t("email ·")}{" "}{t.num(row.pushSent)}{" "}{t("push")}{row.failed ? ` · ${row.failed} failed` : ""}</td>
          <td>{row.running ? t("Sending…") : row.enabled ? t("Active") : t("Paused")}</td>
          <td style={{ whiteSpace: "nowrap" }}>
            <button type="button" className="button-outline" disabled={busy !== ""} onClick={() => { if (window.confirm(`Send “${row.name}” now?`)) void act(row.id, () => call("PATCH", { id: row.id, action: "run" }), "Sent."); }}>{busy === row.id ? t("Sending…") : t("Send now")}</button>{" "}
            <button type="button" className="button-link" disabled={busy !== ""} onClick={() => void act(row.id, () => call("PATCH", { id: row.id, enabled: !row.enabled }), row.enabled ? "Paused." : "Activated.")}>{row.enabled ? t("Pause") : t("Activate")}</button>{" "}
            <button type="button" className="button-link" disabled={busy !== ""} onClick={() => { if (window.confirm(`Delete “${row.name}”?`)) void act(row.id, () => call("DELETE", { id: row.id }), "Deleted."); }}>{t("Delete")}</button>
          </td>
        </tr>)}
          {!campaigns.length && <tr><td colSpan={9}>{t("No campaigns yet.")}</td></tr>}</tbody>
      </table>
    </section>
    <section className="portal-card">
      <h2>{t("New campaign")}</h2>
      {!emailReady && channel !== "PUSH" && <p className="form-error">{t("Email delivery is not configured (SMTP_* or RESEND_API_KEY) — emails will fail until it is.")}</p>}
      {!pushReady && channel !== "EMAIL" && <p className="form-error">{t("Push is not configured (NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) — notifications will not be sent until it is.")}</p>}
      <form onSubmit={create} style={{ display: "grid", gap: 10, maxWidth: 640 }}>
        <label>{t("Name")}<input name="name" required minLength={2} maxLength={120} placeholder={t("Weekend deals")} /></label>
        <label>{t("Channel")}<select value={channel} onChange={(event) => setChannel(event.target.value)}>{channels.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label>{t("Audience")}<select name="audience" required>{audiences.filter((option) => isPush || option.value !== "ALL_SUBSCRIBERS").map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <fieldset style={{ border: 0, padding: 0 }}>
          <legend>{t("Schedule")}</legend>
          {[["ONCE", "Once"], ["DAILY", "Daily"], ["WEEKLY", "Weekly"], ["BIWEEKLY", "Bi-weekly"], ["MONTHLY", "Monthly"]].map(([value, label]) => <label key={value} style={{ marginRight: 12 }}><input type="radio" name="frequency" value={value} defaultChecked={value === "ONCE"} /> {t(label)}</label>)}
        </fieldset>
        <label>{t("Start (optional — default now)")}<input name="startAt" type="datetime-local" /></label>
        <label>{isPush ? t("Notification title") : t("Email subject")}<input name="subject" required minLength={2} maxLength={isPush ? 80 : 150} placeholder={isPush ? t("Price dropped on items you like") : t("New arrivals this week")} /></label>
        <label>{isPush ? t("Notification text") : t("Email text")}<textarea name="body" required minLength={2} maxLength={isPush ? 180 : 5000} rows={isPush ? 3 : 8} placeholder={isPush ? t("Up to 30% off at selected vendors this weekend.") : t("Write the email. Blank lines start a new paragraph.")} /></label>
        <label>{t("Button text (optional)")}<input name="ctaLabel" maxLength={40} placeholder={t("Shop now")} /></label>
        <label>{t("Link (site path or https URL)")}<input name="ctaUrl" maxLength={500} placeholder={t("/categories/fashion")} /></label>
        <small>{t("Links get utm_source / utm_campaign tags automatically so orders show up in Conversion Tracking. Emails include an unsubscribe link and go only to customers who have not unsubscribed.")}</small>
        <button className="button-primary" type="submit" disabled={busy !== ""}>{busy === "create" ? t("Saving…") : t("Save campaign")}</button>
      </form>
    </section>
  </div>;
}
