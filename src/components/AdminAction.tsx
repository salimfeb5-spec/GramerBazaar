"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function AdminAction({ endpoint, label, update }: {
  endpoint: string;
  label: string;
  update: Record<string, string | boolean>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update)
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Update failed.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }

  return <div><button className="button-outline" disabled={busy} onClick={submit}>{busy ? "Updating…" : label}</button>{error && <p role="alert" className="form-error">{error}</p>}</div>;
}
