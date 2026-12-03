"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Landmark, ShieldCheck } from "lucide-react";
import { BankStatusBadge } from "@/components/BankStatusBadge";
import type { BankAccountStatus } from "@/lib/bank-account-status";
import { needsPayoutCode, openStripe, stripeRedirectUrl, stripeResponseError } from "@/lib/stripe-connect-client";
import { useI18n } from "@/components/I18nProvider";

type Props = {
  status: BankAccountStatus;
  /** join: /vendor/join success page (with "Skip for now"). dashboard: reminder on /vendor until connected. */
  variant: "join" | "dashboard";
};

/**
 * "Get Paid to Your Bank Account": opens Stripe Connect onboarding (Express) where the seller adds the
 * payout bank account. Stripe returns here with ?connect=complete (status is re-read from Stripe) or
 * ?connect=refresh (link expired: click again). The account id is saved on the vendor by the API.
 */
export function BankAccountConnect({ status, variant }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [notice, setNotice] = useState("");
  const [stripeUrl, setStripeUrl] = useState<string | null>(null);

  const call = useCallback(async (action: "connect" | "sync") => {
    const response = await fetch("/api/vendor/stripe-account", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, returnTo: variant })
    });
    const body: unknown = await response.json().catch(() => null);
    return { ok: response.ok, body };
  }, [variant]);

  async function connect() {
    setBusy(true);
    setError("");
    setNeedsCode(false);
    setStripeUrl(null);
    try {
      const { ok, body } = await call("connect");
      if (!ok) {
        if (needsPayoutCode(body)) {
          setNeedsCode(true);
          setBusy(false);
          return;
        }
        throw new Error(stripeResponseError(body));
      }
      const url = stripeRedirectUrl(body);
      if (!url) throw new Error("Stripe did not provide a secure page. Please try again.");
      openStripe(url);
      window.setTimeout(() => { setStripeUrl(url); setBusy(false); }, 1500);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We could not open Stripe. Please try again.");
      setBusy(false);
    }
  }

  // Back from Stripe: re-read the account so the status below is current.
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("connect");
    if (result !== "complete" && result !== "refresh") return;
    window.history.replaceState(null, "", window.location.pathname);
    if (result === "refresh") {
      const timer = window.setTimeout(() => setNotice("The Stripe link expired. Click the button again to continue."), 0);
      return () => window.clearTimeout(timer);
    }
    let cancelled = false;
    void call("sync").then(({ ok }) => {
      if (cancelled) return;
      setNotice(ok ? "Thanks! Your bank details were sent to Stripe. Stripe may take a few minutes to confirm them." : "Back from Stripe. Your status will update shortly.");
      router.refresh();
    });
    return () => { cancelled = true; };
  }, [call, router]);

  // Back button from Stripe restores the page from the back/forward cache: re-enable the button.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) setBusy(false); };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const connected = status === "CONNECTED";
  return <section className={`bank-connect bank-connect-${variant}${connected ? " is-connected" : ""}`} aria-labelledby={`bank-connect-${variant}`}>
    <div className="bank-connect-head">
      <span className="bank-connect-icon" aria-hidden="true"><Landmark size={26} /></span>
      <div>
        <h2 id={`bank-connect-${variant}`}>{connected ? t("Bank account connected") : t("Get Paid to Your Bank Account")}</h2>
        <BankStatusBadge status={status} />
      </div>
    </div>
    {connected
      ? <p>{t("Payouts for your sales go to the bank account you added in Stripe. You can change it any time from")}{" "}<Link href="/vendor/earnings">{t("Earnings & payouts")}</Link>.</p>
      : <>
        <p>{t("Add your bank account securely through Stripe to receive payouts when your products are sold.")}</p>
        <p className="bank-connect-secure"><ShieldCheck size={16} aria-hidden="true" />{" "}{t("Stripe keeps your bank details. GramerBazaar never sees your full account number.")}</p>
        <div className="bank-connect-actions">
          <button className="button-primary bank-connect-button" type="button" disabled={busy} onClick={() => void connect()}>
            {busy ? t("Opening Stripe…") : status === "INCOMPLETE" ? t("Finish Bank Account Setup") : t("Connect Bank Account")}
          </button>
          {variant === "join" && <Link className="button-outline" href="/vendor">{t("Skip for now")}</Link>}
        </div>
        {variant === "join" && <p className="bank-connect-later">{t("You can connect it later from your Vendor Dashboard. We'll remind you there.")}</p>}
      </>}
    {notice && <p className="form-success" role="status">{t(notice)}</p>}
    {needsCode && <p className="notice" role="alert">{t("For your security, confirm it's you with a code sent to your email, then connect your bank.")}{" "}<Link className="button-outline" href="/vendor/earnings">{t("Verify & connect")}</Link></p>}
    {error && <p className="form-error" role="alert">{t(error)}</p>}
    {stripeUrl && <p role="status">{t("Stripe did not open automatically.")}{" "}<a className="button-outline" href={stripeUrl} target="_top" rel="noopener">{t("Continue to Stripe")}</a></p>}
  </section>;
}
