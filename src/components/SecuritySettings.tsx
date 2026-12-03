"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startRegistration } from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/types";
import { useI18n } from "@/components/I18nProvider";
import type { Translate } from "@/lib/i18n/translate";

export type PasskeyRow = { id: string; label: string; createdAt: string; lastUsedAt: string | null };
export type SessionRow = { id: string; label: string; method: string; rememberMe: boolean; lastSeenAt: string; expiresAt: string; current: boolean };
export type TrustedDeviceRow = { id: string; label: string; createdAt: string; expiresAt: string; current: boolean };

const methodLabels: Record<string, string> = { PASSWORD: "Email + password", PASSKEY: "Face ID / fingerprint", EMAIL_LINK: "Email link", GOOGLE: "Google", FACEBOOK: "Facebook", OTHER: "Sign-in" };

function when(t: Translate, value: string) {
  return t.date(value, { dateStyle: "medium", timeStyle: "short" });
}

function errorFrom(body: unknown, fallback: string) {
  return typeof body === "object" && body !== null && "error" in body ? String(body.error) : fallback;
}

async function send(url: string, method: "POST" | "DELETE", body: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(errorFrom(json, "Request failed."));
  return json;
}

const subscribeNothing = () => () => undefined;

/** Settings → Security: biometrics, signed-in devices (Remember Me), payout trusted devices. */
export function SecuritySettings({ passkeys, sessions, trustedDevices, showTrustedDevices }: { passkeys: PasskeyRow[]; sessions: SessionRow[]; trustedDevices: TrustedDeviceRow[]; showTrustedDevices: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const webauthn = useSyncExternalStore(subscribeNothing, () => browserSupportsWebAuthn(), () => false);
  const [platform, setPlatform] = useState<boolean | null>(null);

  async function enableBiometrics() {
    setBusy("enable");
    setError("");
    setNotice("");
    try {
      if (!(await platformAuthenticatorIsAvailable())) {
        setPlatform(false);
        throw new Error("This device has no Face ID, Touch ID, fingerprint or Windows Hello set up. Turn it on in your device settings and try again.");
      }
      const start = await send("/api/account/security/passkeys", "POST", { action: "options" });
      if (typeof start !== "object" || start === null || !("options" in start) || !("challengeId" in start)) throw new Error("Biometric setup failed.");
      const attestation = await startRegistration(start.options as PublicKeyCredentialCreationOptionsJSON);
      await send("/api/account/security/passkeys", "POST", { action: "verify", challengeId: String(start.challengeId), response: attestation });
      setNotice("Face ID / fingerprint sign-in is enabled on this device.");
      router.refresh();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Biometric setup failed.";
      setError(/NotAllowedError|cancel|timed out/i.test(message) ? "Biometric setup was cancelled." : /InvalidStateError|already registered/i.test(message) ? "This device is already enabled." : message);
    } finally {
      setBusy("");
    }
  }

  async function act(key: string, run: () => Promise<unknown>, done: string) {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await run();
      setNotice(done);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed.");
    } finally {
      setBusy("");
    }
  }

  async function revokeSession(row: SessionRow) {
    if (!window.confirm(row.current ? "Sign out of this device?" : `Sign out ${row.label}?`)) return;
    await act(row.id, () => send("/api/account/security/sessions", "DELETE", { id: row.id }), "Device signed out.");
    if (row.current) await signOut({ callbackUrl: "/login" });
  }

  return <div className="security-settings" style={{ display: "grid", gap: 16 }}>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {notice && !error && <p role="status" className="notice">{t(notice)}</p>}

    <section className="portal-card" aria-labelledby="biometrics-heading">
      <h2 id="biometrics-heading">{t("Face ID / Fingerprint login")}</h2>
      <p>{t("Sign in with Face ID or Touch ID (iPhone, iPad, Mac), fingerprint or face unlock (Android) or Windows Hello. Your biometric never leaves your device. Email + password always keeps working.")}</p>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={passkeys.length > 0} disabled={!webauthn || busy !== ""} onChange={(event) => { if (event.target.checked) void enableBiometrics(); }} />
        <strong>{t("Face ID / Fingerprint Login")}</strong> {passkeys.length > 0 ? t("— on") : t("— off")}
      </label>
      {!webauthn && <p><small>{t("This browser does not support biometric sign-in.")}</small></p>}
      {platform === false && <p><small>{t("No built-in biometric found on this device.")}</small></p>}
      {passkeys.length > 0 && <>
        <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 8 }}>
          {passkeys.map((passkey) => <li key={passkey.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", borderTop: "1px solid #e2e8e4", paddingTop: 8 }}>
            <span><strong>{passkey.label}</strong><br /><small>{t("Added")}{" "}{when(t, passkey.createdAt)}{passkey.lastUsedAt ? ` · last used ${when(t, passkey.lastUsedAt)}` : ""}</small></span>
            <button className="button-outline" type="button" disabled={busy !== ""} onClick={() => { if (window.confirm(`Remove Face ID / fingerprint sign-in for ${passkey.label}?`)) void act(passkey.id, () => send("/api/account/security/passkeys", "DELETE", { id: passkey.id }), "Biometric sign-in removed."); }}>{t("Remove")}</button>
          </li>)}
        </ul>
        <button className="button-outline" type="button" disabled={!webauthn || busy !== ""} onClick={() => void enableBiometrics()}>{busy === "enable" ? t("Waiting for Face ID / fingerprint…") : t("Add this device")}</button>
      </>}
    </section>

    <section className="portal-card" aria-labelledby="sessions-heading">
      <h2 id="sessions-heading">{t("Trusted devices (signed in)")}</h2>
      <p>{t("Devices where you are signed in. “Remembered” devices stay signed in for 30 days; others sign out after 8 hours of inactivity.")}</p>
      <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 8 }}>
        {sessions.map((row) => <li key={row.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", borderTop: "1px solid #e2e8e4", paddingTop: 8 }}>
          <span><strong>{row.label}</strong>{row.current && <span className="badge" style={{ marginLeft: 6 }}>{t("This device")}</span>}<br />
            <small>{methodLabels[row.method] ?? row.method} · {row.rememberMe ? t("Remembered") : t("Not remembered")}{" "}{t("· active")}{" "}{when(t, row.lastSeenAt)}{" "}{t("· until")}{" "}{when(t, row.expiresAt)}</small></span>
          <button className="button-outline" type="button" disabled={busy !== ""} onClick={() => void revokeSession(row)}>{row.current ? t("Sign out") : t("Revoke")}</button>
        </li>)}
        {!sessions.length && <li><small>{t("No sessions recorded yet. Sessions appear after your next sign-in.")}</small></li>}
      </ul>
      {sessions.filter((row) => !row.current).length > 0 && <button className="button-outline" type="button" disabled={busy !== ""} onClick={() => { if (window.confirm(t("Sign out of all other devices?"))) void act("others", () => send("/api/account/security/sessions", "DELETE", { others: true }), "Signed out of all other devices."); }}>{t("Sign out all other devices")}</button>}
    </section>

    {showTrustedDevices && <section className="portal-card" aria-labelledby="payout-devices-heading">
      <h2 id="payout-devices-heading">{t("Devices trusted for Earnings & payouts")}</h2>
      <p>{t("These devices passed the email code check for Earnings and payout settings (valid 30 days). Removing one asks for a new code there.")}</p>
      <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 8 }}>
        {trustedDevices.map((row) => <li key={row.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", borderTop: "1px solid #e2e8e4", paddingTop: 8 }}>
          <span><strong>{row.label}</strong>{row.current && <span className="badge" style={{ marginLeft: 6 }}>{t("This device")}</span>}<br /><small>{t("Verified")}{" "}{when(t, row.createdAt)}{" "}{t("· until")}{" "}{when(t, row.expiresAt)}</small></span>
          <button className="button-outline" type="button" disabled={busy !== ""} onClick={() => void act(row.id, () => send("/api/account/security/trusted-devices", "DELETE", { id: row.id }), "Device removed.")}>{t("Remove")}</button>
        </li>)}
        {!trustedDevices.length && <li><small>{t("No trusted devices.")}</small></li>}
      </ul>
    </section>}
  </div>;
}
