"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

const nextStatus: Record<string, string> = {
  PENDING: "CONFIRMED",
  PAID: "PROCESSING",
  CONFIRMED: "PROCESSING",
};

export function AdminOrderAction({ orderId, status }: { orderId: string; status: string }) {
  const { t } = useI18n();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const following = nextStatus[status];
  async function update(next: string) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next })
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
  return <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
    {following && <button className="button-primary" disabled={busy} onClick={() => update(following)}>{t("Mark")}{" "}{following.toLowerCase()}</button>}
    {["PENDING", "CONFIRMED", "PROCESSING"].includes(status) && <button className="button-outline" disabled={busy} onClick={() => update("CANCELLED")}>{t("Cancel")}</button>}
    {error && <span role="alert" className="form-error">{t(error)}</span>}
  </div>;
}
