"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

export function AffiliateStripeAccount({ connected, ready }: { connected: boolean; ready: boolean }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  async function run(action: "connect" | "manage" | "sync") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/affiliate/stripe-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action })
      });
      const result: { error?: string; url?: string } = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not manage your Stripe account.");
      if (action === "sync") {
        router.refresh();
      } else {
        if (!result.url) throw new Error("Stripe did not return a connection link.");
        window.location.assign(result.url);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not manage your Stripe account.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="portal-card" aria-label={t("Affiliate payout account")}>
    <h2>{t("Stripe payout account")}</h2>
    <p>{!connected ? t("Not connected.") : ready ? t("Stripe reports the account is ready for transfers and payouts.") : t("Stripe onboarding or account verification is incomplete.")}</p>
    <p>{t("Approved earnings (minimum $1.00 per payout) are transferred to this account after the delivery hold. Transfers require completed onboarding.")}</p>
    <button type="button" className="button-outline" disabled={busy} onClick={() => run("connect")}>{connected ? t("Continue onboarding") : t("Connect Stripe")}</button>{" "}
    {connected && <><button type="button" className="button-outline" disabled={busy} onClick={() => run("sync")}>{t("Refresh status")}</button>{" "}
      <button type="button" className="button-outline" disabled={busy} onClick={() => run("manage")}>{t("Manage Stripe account")}</button></>}
    {error && <p className="form-error" role="alert">{t(error)}</p>}
  </section>;
}
