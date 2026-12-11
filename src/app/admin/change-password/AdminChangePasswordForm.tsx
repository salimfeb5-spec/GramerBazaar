"use client";

import { useState, type FormEvent } from "react";
import { signOut } from "next-auth/react";
import { Check, Eye, EyeOff, KeyRound, Loader2, X } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { passwordChecks } from "@/lib/password-strength";

function PasswordField({ id, label, value, onChange, autoComplete }: { id: string; label: string; value: string; onChange: (value: string) => void; autoComplete: string }) {
  const { t } = useI18n();
  const [show, setShow] = useState(false);
  return <div className="form-field admin-password-field">
    <label htmlFor={id}>{label}</label>
    <div className="admin-password-input">
      <input id={id} type={show ? "text" : "password"} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete} required maxLength={128} />
      <button type="button" onClick={() => setShow(!show)} aria-label={show ? t("Hide password") : t("Show password")}>{show ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}</button>
    </div>
  </div>;
}

export function AdminChangePasswordForm() {
  const { t } = useI18n();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const checks = passwordChecks(next);
  const strong = checks.every((check) => check.ok);
  const matches = confirm.length > 0 && next === confirm;
  const score = checks.filter((check) => check.ok).length;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!strong) { setError("Use at least 12 characters with upper- and lower-case letters, a number and a symbol."); return; }
    if (!matches) { setError("The new passwords do not match."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/admin/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword: current, newPassword: next, confirmPassword: confirm }) });
      const body = await response.json().catch(() => null) as { updated?: boolean; error?: string } | null;
      if (!response.ok || !body?.updated) throw new Error(body?.error ?? "We could not change your password. Please try again.");
      setDone(true);
      setCurrent(""); setNext(""); setConfirm("");
      window.setTimeout(() => { void signOut({ callbackUrl: "/admin/login" }); }, 2500);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We could not change your password. Please try again.");
    } finally { setBusy(false); }
  }

  if (done) return <section className="form-card admin-password-card" role="status">
    <p className="admin-password-success"><Check size={20} aria-hidden /> {t("Password updated. Signing you out — sign in again with your new password.")}</p>
  </section>;

  return <form className="form-card admin-password-card" onSubmit={submit}>
    <h2><KeyRound size={20} aria-hidden /> {t("Change Password")}</h2>
    {error ? <div role="alert" className="form-error">{t(error)}</div> : null}
    <PasswordField id="currentPassword" label={t("Current Password")} value={current} onChange={setCurrent} autoComplete="current-password" />
    <PasswordField id="newPassword" label={t("New Password")} value={next} onChange={setNext} autoComplete="new-password" />
    <div className={`admin-password-meter s${score}`} aria-hidden="true"><span /></div>
    <ul className="admin-password-checks">{checks.map((check) => <li key={check.id} className={check.ok ? "ok" : ""}>{check.ok ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}{t(check.label)}</li>)}</ul>
    <PasswordField id="confirmPassword" label={t("Confirm New Password")} value={confirm} onChange={setConfirm} autoComplete="new-password" />
    {confirm && !matches ? <p className="form-error" style={{ marginTop: -6 }}>{t("The new passwords do not match.")}</p> : null}
    <button className="button-primary" type="submit" disabled={busy || !current || !strong || !matches}>{busy ? <><Loader2 size={16} className="dbz-spin" aria-hidden /> {t("Updating…")}</> : t("Update Password")}</button>
  </form>;
}
