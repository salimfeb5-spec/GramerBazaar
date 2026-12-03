"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/I18nProvider";

export function EmailRequestForm({ mode, initialEmail = "" }: { mode: "reset" | "verification"; initialEmail?: string }) {
  const { t } = useI18n();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    const form = event.currentTarget;
    try {
      const response = await fetch(mode === "reset" ? "/api/auth/forgot-password" : "/api/auth/send-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: new FormData(form).get("email") })
      });
      let body: unknown = null;
      if (response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
        try {
          body = await response.json() as unknown;
        } catch {
          body = null;
        }
      }
      if (!response.ok) {
        const detail = typeof body === "object" && body !== null && "error" in body ? String(body.error) : "";
        throw new Error(detail || `The request failed (HTTP ${response.status}).`);
      }
      setMessage(mode === "reset"
        ? "Check your inbox and spam/Junk folder. If an account exists with this email address, a password reset link has been sent."
        : "If that account needs verification, a verification email is on its way.");
      form.reset();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We could not send the email. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (message) return <section className="form-card" aria-live="polite">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Your GramerBazaar account")}</span>
    <h1>{mode === "reset" ? t("Check your email") : t("Check your inbox")}</h1>
    <div role="status" className="notice">{t(message)}</div>
    <p className="subpage-lead">{t("If the message does not arrive, check your spam/Junk folder or")}{" "}<Link href="/support">{t("contact support")}</Link>.</p>
    <Link href="/login" className="button-light">{t("Back to Login")}</Link>
  </section>;

  return <form className="form-card" onSubmit={submit}>
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Your GramerBazaar account")}</span>
    <h1>{mode === "reset" ? t("Reset your password") : t("Verify your email")}</h1>
    <p className="subpage-lead">{mode === "reset"
      ? t("Enter the email address on your account and we’ll send a secure reset link.")
      : t("Enter the email address you registered with and we’ll send a fresh verification link.")}</p>
    {error && <div role="alert" className="form-error">{t(error)}</div>}
    {message && <div role="status" className="notice">{t(message)}</div>}
    <div className="form-field"><label htmlFor="email">{t("Email address")}</label><input id="email" name="email" type="email" required autoComplete="email" defaultValue={initialEmail} /></div>
    <button className="button-primary" disabled={busy}>{busy ? t("Sending…") : mode === "verification" ? t("Resend verification email") : t("Send Reset Link")}</button>
  </form>;
}
