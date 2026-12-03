"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

type Props = {
  /** Why verification is needed (new device, expired, email/password changed). */
  reason: string;
  maskedEmail: string;
  endpoint?: string;
};

function messageFrom(body: unknown, fallback: string) {
  return typeof body === "object" && body !== null && "error" in body ? String(body.error) : fallback;
}

/** Email OTP step before Earnings / payout settings. Mobile friendly (one-time-code autofill). */
export function SecurityCodeGate({ reason, maskedEmail, endpoint = "/api/security/payout-access" }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [sent, setSent] = useState(false);
  const [sentTo, setSentTo] = useState(maskedEmail);
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const send = useCallback(async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "send" }) });
      const body: unknown = await response.json().catch(() => null);
      const code = typeof body === "object" && body !== null && "code" in body ? String(body.code) : "";
      if (code === "COOLDOWN") {
        // A code was sent moments ago (e.g. page refresh): use that one.
        setSent(true);
        setNotice("A code was just sent. Check your inbox (and spam folder).");
        return;
      }
      if (!response.ok) throw new Error(messageFrom(body, "We could not send the code."));
      if (typeof body === "object" && body !== null && "sentTo" in body) setSentTo(String(body.sentTo));
      setSent(true);
      setNotice("Code sent. It expires in 10 minutes.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We could not send the code.");
    } finally {
      setBusy(false);
    }
  }, [endpoint]);

  // Opening Earnings sends the code immediately.
  const autoSent = useRef(false);
  useEffect(() => {
    if (autoSent.current) return;
    autoSent.current = true;
    const timer = window.setTimeout(() => void send(), 0);
    return () => window.clearTimeout(timer);
  }, [send]);

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "verify", code, remember }) });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(messageFrom(body, "Verification failed."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Verification failed.");
      setBusy(false);
    }
  }

  return <section className="portal-card security-gate" aria-labelledby="security-gate-heading" style={{ maxWidth: 460 }}>
    <h2 id="security-gate-heading">{t("Verify it's you")}</h2>
    <p>{reason}</p>
    {!sent ? <>
      <p>{busy ? <>{t("Sending a 6-digit code to")}{" "}<strong>{sentTo}</strong>…</> : <>{t("We'll email a 6-digit code to")}{" "}<strong>{sentTo}</strong>.</>}</p>
      {!busy && <button className="button-primary" type="button" onClick={() => void send()} style={{ width: "100%" }}>{t("Email me a code")}</button>}
    </> : <form onSubmit={verify}>
      <p>{t("Enter the code sent to")}{" "}<strong>{sentTo}</strong>.</p>
      <div className="form-field">
        <label htmlFor="security-code">{t("6-digit code")}</label>
        <input id="security-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required
          value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          style={{ fontSize: 24, letterSpacing: 8, textAlign: "center" }} autoFocus />
      </div>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />{" "}{t("Remember this device for 30 days")}</label>
      <button className="button-primary" type="submit" disabled={busy || code.length !== 6} style={{ width: "100%", marginTop: 12 }}>{busy ? t("Verifying…") : t("Verify")}</button>
      <button className="button-link" type="button" onClick={() => void send()} disabled={busy} style={{ marginTop: 8 }}>{t("Send a new code")}</button>
    </form>}
    {notice && !error && <p role="status">{t(notice)}</p>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
  </section>;
}
