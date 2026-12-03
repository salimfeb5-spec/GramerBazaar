"use client";

import { FormEvent, useState } from "react";
import { useI18n } from "@/components/I18nProvider";

export function GuestOrderLookup() {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setState("sending");
    setError("");
    try {
      const response = await fetch("/api/guest/order-lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderNumber: String(fields.get("orderNumber") ?? ""), email: String(fields.get("email") ?? "") })
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Please try again.");
      setState("sent");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Please try again.");
      setState("idle");
    }
  }
  if (state === "sent") return <p className="notice" role="status">{t("If that order exists, we've emailed the link to it. Check your inbox (and spam folder).")}</p>;
  return <form className="form-card" onSubmit={submit} style={{ maxWidth: 480 }}>
    <div className="form-field"><label htmlFor="orderNumber">{t("Order number")}</label><input id="orderNumber" name="orderNumber" required minLength={4} maxLength={40} placeholder="GB-…" autoCapitalize="characters" /></div>
    <div className="form-field"><label htmlFor="lookupEmail">{t("Email used at checkout")}</label><input id="lookupEmail" name="email" type="email" inputMode="email" autoComplete="email" required maxLength={254} /></div>
    {error && <p className="form-error" role="alert">{t(error)}</p>}
    <button className="button-primary" disabled={state === "sending"}>{state === "sending" ? t("Sending…") : t("Email me my order link")}</button>
  </form>;
}
