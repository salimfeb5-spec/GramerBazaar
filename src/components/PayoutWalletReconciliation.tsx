"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

export function PayoutWalletReconciliation({ payoutId }: { payoutId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function reconcile() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/payouts/${payoutId}`, { method: "PATCH" });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Wallet reconciliation failed.");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Wallet reconciliation failed.");
    } finally {
      setBusy(false);
    }
  }

  return <div><button className="button-outline" disabled={busy} onClick={() => void reconcile()}>{t("Reconcile held wallet balance")}</button>{error && <p role="alert" className="form-error">{t(error)}</p>}</div>;
}
