"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/I18nProvider";

type VerificationStatus = { email: string; verified: boolean };

export function VerificationWaiting({ deliveryFailed }: { deliveryFailed: boolean }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<VerificationStatus | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const response = await fetch("/api/auth/verification-status", { cache: "no-store" });
        const data: unknown = await response.json();
        if (!response.ok || typeof data !== "object" || data === null || !("email" in data) || typeof data.email !== "string" || !("verified" in data) || typeof data.verified !== "boolean") {
          throw new Error(response.status === 401 || response.status === 404
            ? "Verification status is unavailable. Request another email."
            : "Could not check verification status. Retrying shortly.");
        }
        if (!active) return;
        setStatus({ email: data.email, verified: data.verified });
        setError("");
        if (data.verified) return;
      } catch (caught) {
        if (!active) return;
        console.error("Verification status check failed.", caught);
        setError(caught instanceof Error ? caught.message : "Could not check verification status.");
      }
      if (active) timer = setTimeout(check, 15000);
    }
    void check();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  async function resend() {
    if (!status || busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/auth/send-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: status.email })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Could not send verification email.");
      setMessage(t("If your account still needs verification, a new email is on its way. Use the newest link."));
    } catch (caught) {
      console.error("Verification email resend failed.", caught);
      setError(caught instanceof Error ? caught.message : "Could not send verification email.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="subpage" style={{ paddingTop: 32 }}>
    <div className="form-card">
      {status?.verified ? <>
        <h1>{t("Email verified successfully.")}</h1>
        <p role="status" className="notice">{t("Welcome to GramerBazaar.")}</p>
        <p>{t("If you verified on another device, sign in on this device to access your account.")}</p>
        <Link className="button-primary" href="/account">{t("Go to My Account")}</Link>
      </> : <>
        <h1>{t("Account created successfully.")}</h1>
        {!deliveryFailed && <p className="subpage-lead">{t("We sent a verification email to:")}</p>}
        {deliveryFailed && <p className="subpage-lead">{t("Registered email address:")}</p>}
        {status && <p><strong>{status.email}</strong></p>}
        {(!deliveryFailed || message) && <p>{t("Please check your inbox and click the verification link.")}</p>}
        {deliveryFailed && !message && <p role="alert" className="form-error">{t("Your account was created, but the verification email could not be sent. Please request another email or contact support.")}</p>}
        {error && <p role="alert" className="form-error">{t(error)} <Link href="/verify-email?request=1">{t("Request another email")}</Link></p>}
        {message && <p role="status" className="notice">{t(message)}</p>}
        {status && <button type="button" className="button-outline" disabled={busy} onClick={resend}>{busy ? t("Sending…") : t("Resend verification email")}</button>}
      </>}
    </div>
  </main>;
}
