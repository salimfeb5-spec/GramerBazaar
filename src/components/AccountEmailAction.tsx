"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { PasswordField } from "@/components/PasswordField";

/** welcome: guest checkout customer creating their account (first password). */
export function AccountEmailAction({ token, welcome = false }: { token: string; welcome?: boolean }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    if (form.get("password") !== form.get("confirmPassword")) {
      setError("The passwords do not match.");
      setBusy(false);
      return;
    }
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password: form.get("password") })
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
      setMessage(welcome ? "Your account is ready and your guest orders are linked to it. You can now sign in." : "Your password has been updated. You can now sign in.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We could not complete this request.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="subpage" style={{ paddingTop: 32 }}>
    <form className="form-card" onSubmit={submit}>
      <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Your GramerBazaar account</span>
      <h1>{welcome ? "Create your password" : "Choose a new password"}</h1>
      {!message && <>
        <div className="form-field"><label htmlFor="password">New password</label><PasswordField id="password" name="password" required minLength={10} maxLength={128} autoComplete="new-password" pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{10,}" /><small>At least 10 characters, with uppercase, lowercase, and a number.</small></div>
        <div className="form-field"><label htmlFor="confirmPassword">Confirm new password</label><PasswordField id="confirmPassword" name="confirmPassword" required minLength={10} maxLength={128} autoComplete="new-password" pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{10,}" /></div>
      </>}
      {error && <div role="alert" className="form-error">{error}</div>}
      {message && <div role="status" className="notice">{message} <Link href="/login">Sign in</Link></div>}
      {!message && <button className="button-primary" disabled={busy}>{busy ? "Working…" : welcome ? "Create account" : "Update password"}</button>}
    </form>
  </main>;
}
