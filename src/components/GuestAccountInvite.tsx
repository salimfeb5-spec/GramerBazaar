"use client";

import { useState } from "react";
import { useI18n } from "@/components/I18nProvider";

/** "Create an account" for a guest order: emails a set-password link (proves the email belongs to them). */
export function GuestAccountInvite({ orderId, token }: { orderId: string; token: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");
  async function send() {
    setState("sending");
    try {
      const response = await fetch("/api/guest/account-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, token })
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "We could not send the email.");
      setState("sent");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "We could not send the email.");
      setState("error");
    }
  }
  if (state === "sent") return <p className="notice" role="status">{t("Check your email: we sent a link to create your password. Your guest orders will be linked to your new account.")}</p>;
  return <div>
    <p><strong>{t("Save time next order.")}</strong>{" "}{t("Create a free account to see all your orders, request returns and check out faster. Your guest orders will be linked automatically.")}</p>
    <button type="button" className="button-primary" onClick={() => void send()} disabled={state === "sending"}>{state === "sending" ? t("Sending…") : t("Create my account")}</button>
    {state === "error" && <p className="form-error" role="alert">{t(message)}</p>}
  </div>;
}
