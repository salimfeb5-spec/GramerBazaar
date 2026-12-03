"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { supportCategories } from "@/lib/support-categories";

type Props = { defaultName?: string; defaultEmail?: string; signedIn: boolean };

export function SupportForm({ defaultName = "", defaultEmail = "", signedIn }: Props) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; ticketNumber: string; signedIn: boolean } | null>(null);

  function validate(form: FormData) {
    const next: Record<string, string> = {};
    const text = (key: string) => String(form.get(key) ?? "").trim();
    if (text("name").length < 2) next.name = "Name is required";
    if (!/^\S+@\S+\.\S+$/.test(text("email"))) next.email = "A valid email is required";
    if (!text("category")) next.category = "Category is required";
    if (text("subject").length < 3) next.subject = "Subject is required (at least 3 characters)";
    if (text("message").length < 10) next.message = "Message is required (at least 10 characters)";
    const file = form.get("attachment");
    if (file instanceof File && file.size > 5 * 1024 * 1024) next.attachment = "Attachment must be 5 MB or smaller";
    return next;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const found = validate(data);
    setErrors(found);
    setFormError("");
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const response = await fetch("/api/support", { method: "POST", body: data });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Could not submit your request.");
      setDone(body as { id: string; ticketNumber: string; signedIn: boolean });
      form.reset();
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Could not submit your request.");
    } finally {
      setBusy(false);
    }
  }

  if (done) return <div className="notice" role="status">
    <strong>Thanks — your request was submitted.</strong>
    <p>Your ticket number is <strong>{done.ticketNumber}</strong>. Our team will reply by email.</p>
    {done.signedIn ? <p><Link className="button-outline" href={`/support/${done.id}`}>View ticket</Link></p> : <p>Sign in with the same account next time to follow your ticket history.</p>}
  </div>;

  const field = (key: string) => ({ "aria-invalid": errors[key] ? true : undefined, "aria-describedby": errors[key] ? `support-${key}-error` : undefined, className: errors[key] ? "field-invalid" : undefined });
  const message = (key: string) => errors[key] ? <small id={`support-${key}-error`} className="field-error" role="alert">{errors[key]}</small> : null;

  return <form className="form-card support-form" onSubmit={submit} noValidate>
    {formError && <div role="alert" className="form-error">{formError}</div>}
    <div className="form-field"><label htmlFor="support-name">Name *</label><input id="support-name" name="name" defaultValue={defaultName} maxLength={100} autoComplete="name" {...field("name")} />{message("name")}</div>
    <div className="form-field"><label htmlFor="support-email">Email *</label><input id="support-email" name="email" type="email" defaultValue={defaultEmail} readOnly={signedIn && Boolean(defaultEmail)} maxLength={200} autoComplete="email" {...field("email")} />{message("email")}</div>
    <div className="form-field"><label htmlFor="support-category">Category *</label><select id="support-category" name="category" defaultValue="" {...field("category")}><option value="" disabled>Select a category</option>{supportCategories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>{message("category")}</div>
    <div className="form-field"><label htmlFor="support-subject">Subject *</label><input id="support-subject" name="subject" maxLength={150} {...field("subject")} />{message("subject")}</div>
    <div className="form-field"><label htmlFor="support-message">Message *</label><textarea id="support-message" name="message" rows={6} maxLength={5000} {...field("message")} />{message("message")}</div>
    <div className="form-field"><label htmlFor="support-attachment">Attachment (optional)</label><input id="support-attachment" name="attachment" type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,.txt" {...field("attachment")} /><small>PNG, JPG, WEBP, PDF or TXT; up to 5 MB.</small>{message("attachment")}</div>
    <button className="button-primary" disabled={busy}>{busy ? "Submitting…" : "Submit request"}</button>
  </form>;
}
