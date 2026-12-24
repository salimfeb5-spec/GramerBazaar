"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, UserPlus } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";

async function send(url: string, method: "POST" | "PATCH", body: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data: unknown = await response.json().catch(() => ({}));
  const field = (key: string) => typeof data === "object" && data !== null && key in data ? String((data as Record<string, unknown>)[key]) : "";
  if (!response.ok) throw new Error(field("error") || "Request failed.");
  return field("message");
}

export function CreateSubAdminForm({ remaining }: { remaining: number }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const full = remaining <= 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (name: string) => String(data.get(name) ?? "");
    setBusy(true); setError(""); setDone("");
    try {
      await send("/api/admin/sub-admins", "POST", { name: value("name"), email: value("email"), password: value("password"), storeName: value("storeName") });
      setDone(`Sub-Admin created for ${value("email")}. Share the email and password with them; they sign in at /admin/login.`);
      form.reset();
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="form-card subadmin-form" onSubmit={submit} autoComplete="off">
    <div className="subadmin-form-head">
      <span className="subadmin-form-icon" aria-hidden="true"><UserPlus size={18} /></span>
      <div>
        <h2>{t("Create Sub-Admin")}</h2>
        <p>{t("The Sub-Admin signs in with this email and password.")}</p>
      </div>
    </div>
    <fieldset className="subadmin-fields" disabled={busy || full}>
      <div className="form-field">
        <label htmlFor="sa-name">{t("Full name")}</label>
        <input id="sa-name" name="name" required minLength={2} maxLength={80} placeholder={t("Jane Smith")} />
      </div>
      <div className="form-field">
        <label htmlFor="sa-email">{t("Email address")}</label>
        <input id="sa-email" name="email" type="email" required maxLength={254} autoComplete="off" placeholder={t("jane@example.com")} />
      </div>
      <div className="form-field">
        <label htmlFor="sa-password">{t("Password")}</label>
        <div className="subadmin-password">
          <input id="sa-password" name="password" type={showPassword ? "text" : "password"} required minLength={10} maxLength={128} autoComplete="new-password" aria-describedby="sa-password-hint" />
          <button type="button" className="subadmin-password-toggle" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? t("Hide password") : t("Show password")}>
            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
        <small id="sa-password-hint" className="subadmin-hint">{t("At least 10 characters with uppercase, lowercase and a number.")}</small>
      </div>
      <div className="form-field">
        <label htmlFor="sa-store">{t("Store name")}</label>
        <input id="sa-store" name="storeName" required minLength={2} maxLength={60} placeholder={t("Dhaka Fashion House")} aria-describedby="sa-store-hint" />
        <small id="sa-store-hint" className="subadmin-hint">{t("Shown publicly as “Sold by")}{" "}{"{store name}"}{t("” and in the store listing.")}</small>
      </div>
    </fieldset>
    {full && <p className="notice" role="status">{t("The limit of 15 Sub-Admins has been reached. Delete one to add another.")}</p>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {done && <p role="status" className="notice">{done}</p>}
    <div className="subadmin-form-actions">
      <button type="submit" className="button-primary" disabled={busy || full}>{busy ? t("Creating…") : t("Create Sub-Admin")}</button>
    </div>
  </form>;
}

export function SubAdminActions({ userId, isActive, name, email = "", storeName = "" }: { userId: string; isActive: boolean; name: string; email?: string; storeName?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [password, setPassword] = useState("");

  async function run(body: Record<string, string>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      setMessage(await send(`/api/admin/sub-admins/${userId}`, "PATCH", body));
      setPassword(""); setResetOpen(false); setEditOpen(false);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="subadmin-actions">
    <div className="subadmin-action-row">
      {isActive
        ? <button type="button" className="button-outline" disabled={busy} onClick={() => run({ action: "suspend" }, `Suspend ${name}? They are signed out and cannot sign in until reactivated.`)}>{t("Suspend")}</button>
        : <button type="button" className="button-outline" disabled={busy} onClick={() => run({ action: "reactivate" })}>{t("Reactivate")}</button>}
      <button type="button" className="button-outline" disabled={busy} onClick={() => setEditOpen((open) => !open)} aria-expanded={editOpen}>{t("Edit")}</button>
      <button type="button" className="button-outline" disabled={busy || !isActive} onClick={() => run({ action: "send_reset_email" }, `Send ${name} a password reset link by email?`)}>{t("Send reset email")}</button>
      <button type="button" className="button-outline" disabled={busy} onClick={() => setResetOpen((open) => !open)} aria-expanded={resetOpen}>{t("Reset password")}</button>
      <button type="button" className="button-outline subadmin-danger" disabled={busy} onClick={() => run({ action: "delete" }, `Delete ${name}? Their sign-in is blocked permanently and the slot is freed. The store listing is kept.`)}>{t("Delete")}</button>
    </div>
    {editOpen && <form className="subadmin-reset subadmin-edit" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const value = (key: string) => String(data.get(key) ?? "").trim();
      void run({ action: "edit", name: value("name"), email: value("email"), ...(storeName ? { storeName: value("storeName") } : {}) });
    }}>
      <label className="sr-only" htmlFor={`edit-name-${userId}`}>{t("Full name")}</label>
      <input id={`edit-name-${userId}`} name="name" defaultValue={name} required minLength={2} maxLength={80} placeholder={t("Full name")} />
      <label className="sr-only" htmlFor={`edit-email-${userId}`}>{t("Email address")}</label>
      <input id={`edit-email-${userId}`} name="email" type="email" defaultValue={email} required maxLength={254} placeholder={t("Email address")} autoComplete="off" />
      {storeName && <><label className="sr-only" htmlFor={`edit-store-${userId}`}>{t("Store name")}</label>
        <input id={`edit-store-${userId}`} name="storeName" defaultValue={storeName} required minLength={2} maxLength={60} placeholder={t("Store name")} /></>}
      <button type="submit" className="button-primary" disabled={busy}>{t("Save")}</button>
    </form>}
    {resetOpen && <form className="subadmin-reset" onSubmit={(event) => { event.preventDefault(); void run({ action: "reset_password", password }); }}>
      <label className="sr-only" htmlFor={`reset-${userId}`}>{t("New password")}</label>
      <input id={`reset-${userId}`} type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t("New password (min. 10 characters)")} autoComplete="new-password" minLength={10} maxLength={128} required />
      <button type="submit" className="button-primary" disabled={busy || password.length < 10}>{t("Save")}</button>
    </form>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {message && <p role="status" className="subadmin-message">{t(message)}</p>}
  </div>;
}
