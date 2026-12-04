"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { PasswordField } from "@/components/PasswordField";
import { useI18n } from "@/components/I18nProvider";

export function FirstAdminSetupForm() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? "");
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: value("token"), name: value("name"), email: value("email"), password: value("password") })
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Setup failed.");
      setDone(value("email"));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Setup failed.");
    } finally {
      setBusy(false);
    }
  }

  if (done) return <p className="notice" role="status">{t("Master Admin created for")}{" "}<strong>{done}</strong>.{" "}<Link href="/admin/login">{t("Sign in to the admin panel")}</Link></p>;

  return <form onSubmit={submit} autoComplete="off">
    <p className="subpage-lead">{t("Create the Master Admin (owner) account. This page locks itself once the account exists.")}</p>
    {error && <div role="alert" className="form-error">{t(error)}</div>}
    <div className="form-field"><label htmlFor="setup-token">{t("Setup token")}</label><input id="setup-token" name="token" type="password" required autoComplete="off" /></div>
    <div className="form-field"><label htmlFor="setup-name">{t("Full name")}</label><input id="setup-name" name="name" required minLength={2} maxLength={80} autoComplete="name" /></div>
    <div className="form-field"><label htmlFor="setup-email">{t("Email address")}</label><input id="setup-email" name="email" type="email" required maxLength={254} autoComplete="email" /></div>
    <div className="form-field"><label htmlFor="setup-password">{t("Password")}</label><PasswordField id="setup-password" name="password" required minLength={12} maxLength={128} autoComplete="new-password" /><small style={{ color: "#758078" }}>{t("At least 12 characters with uppercase, lowercase and a number.")}</small></div>
    <button className="button-primary" style={{ width: "100%" }} disabled={busy}>{busy ? t("One moment…") : t("Create Master Admin")}</button>
  </form>;
}
