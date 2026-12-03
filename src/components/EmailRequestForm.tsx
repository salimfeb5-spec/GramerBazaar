"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";

export function EmailRequestForm({ mode, initialEmail = "" }: { mode: "reset" | "verification"; initialEmail?: string }) {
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Your GramerBazaar account</span>
    <h1>{mode === "reset" ? "Check your email" : "Check your inbox"}</h1>
    <div role="status" className="notice">{message}</div>
    <p className="subpage-lead">If the message does not arrive, check your spam/Junk folder or <Link href="/support">contact support</Link>.</p>
    <Link href="/login" className="button-light">
  Back to Login
</Link>
  </section>;

  return <form className="form-card" onSubmit={submit}>
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Your GramerBazaar account</span>
    <h1>{mode === "reset" ? "Reset your password" : "Verify your email"}</h1>
    <p className="subpage-lead">{mode === "reset"
      ? "Enter the email address on your account and we’ll send a secure reset link."
      : "Enter the email address you registered with and we’ll send a fresh verification link."}</p>
    {error && <div role="alert" className="form-error">{error}</div>}
    {message && <div role="status" className="notice">{message}</div>}
    <div className="form-field"><label htmlFor="email">Email address</label><input id="email" name="email" type="email" required autoComplete="email" defaultValue={initialEmail} /></div>
    <button className="button-primary" disabled={busy}>{busy ? "Sending…" : mode === "verification" ? "Resend verification email" : "Send Reset Link"}</button>
  </form>;
}
