"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

function errorFrom(body: unknown, fallback: string) {
  return typeof body === "object" && body !== null && "error" in body ? String(body.error) : fallback;
}

/** Notifications settings: primary + one verified secondary notification email (vendors and customers). */
export function VendorNotificationEmails({ primaryEmail, secondaryEmail, endpoint = "/api/vendor/notification-emails", description = "New order / paid, shipped, delivered, refund request, return request and security emails go to both addresses (maximum 2)." }: { primaryEmail: string; secondaryEmail: string | null; endpoint?: string; description?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [editing, setEditing] = useState(!secondaryEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  
  async function call(method: "POST" | "DELETE", body: unknown) {
    const response = await fetch(endpoint, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new Error(errorFrom(json, "Request failed."));
    return json;
  }

  async function sendCode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const target = pending ?? email.trim().toLowerCase();
    setBusy(true); setError(""); setNotice("");
    try {
      await call("POST", { action: "send", email: target });
      setPending(target);
      setNotice(`We sent a 6-digit code to ${target}. It expires in 10 minutes.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await call("POST", { action: "verify", code });
      setPending(null); setCode(""); setEmail(""); setEditing(false);
      setNotice("Secondary email verified. It now receives all order notifications.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Stop sending order notifications to ${secondaryEmail}?`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await call("DELETE", {});
      setEditing(true);
      setNotice("Secondary email removed.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="portal-card" aria-labelledby="notification-emails-heading" style={{ marginBottom: 16 }}>
    <h2 id="notification-emails-heading">{t("Notification emails")}</h2>
    <p>{description}</p>
    <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "6px 14px" }}>
      <dt>{t("Primary")}</dt><dd><strong>{primaryEmail}</strong> <small>{t("(your sign-in email — change it in your profile)")}</small></dd>
      <dt>{t("Secondary")}</dt><dd>{secondaryEmail ? <><strong>{secondaryEmail}</strong> <small>{t("verified · notifications only, cannot sign in")}</small></> : <small>{t("Not set")}</small>}</dd>
    </dl>
    {secondaryEmail && !editing && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <button className="button-outline" type="button" onClick={() => setEditing(true)} disabled={busy}>{t("Change")}</button>
      <button className="button-outline" type="button" onClick={() => void remove()} disabled={busy}>{t("Remove")}</button>
    </div>}
    {editing && !pending && <form onSubmit={sendCode} style={{ display: "grid", gap: 8, maxWidth: 420 }}>
      <label htmlFor="secondary-email">{secondaryEmail ? t("New secondary email") : t("Secondary email")}</label>
      <input id="secondary-email" type="email" inputMode="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder={t("owner@company.com")} />
      <button className="button-primary" type="submit" disabled={busy || !email.trim()}>{busy ? t("Sending…") : t("Send verification code")}</button>
      {secondaryEmail && <button className="button-link" type="button" onClick={() => setEditing(false)}>{t("Cancel")}</button>}
    </form>}
    {pending && <form onSubmit={verify} style={{ display: "grid", gap: 8, maxWidth: 420 }}>
      <label htmlFor="secondary-code">{t("Code sent to")}{" "}{pending}</label>
      <input id="secondary-code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} style={{ fontSize: 22, letterSpacing: 6, textAlign: "center" }} />
      <button className="button-primary" type="submit" disabled={busy || code.length !== 6}>{busy ? t("Verifying…") : t("Verify and activate")}</button>
      <button className="button-link" type="button" onClick={() => void sendCode()} disabled={busy}>{t("Send a new code")}</button>
      <button className="button-link" type="button" onClick={() => { setPending(null); setCode(""); }} disabled={busy}>{t("Use a different email")}</button>
    </form>}
    {notice && !error && <p role="status">{t(notice)}</p>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
  </section>;
}
