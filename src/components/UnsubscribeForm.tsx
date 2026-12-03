"use client";

import { useState } from "react";

export function UnsubscribeForm({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function unsubscribe() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/marketing/unsubscribe?token=${encodeURIComponent(token)}`, { method: "POST" });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Could not unsubscribe.");
      setMessage("You have unsubscribed from marketing emails. Transactional emails are not affected.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not unsubscribe.");
    } finally { setBusy(false); }
  }
  return <section className="form-card">
    {message ? <p className="notice" role="status">{message}</p> : <button className="button-primary" disabled={busy || !token} onClick={unsubscribe}>{busy ? "Updating…" : "Unsubscribe from marketing emails"}</button>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <p>You can change this preference later from your account.</p>
  </section>;
}
