"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { openStripe, stripeRedirectUrl, stripeResponseError } from "@/lib/stripe-connect-client";
import { useI18n } from "@/components/I18nProvider";

type PaymentInformationProps = {
  maskedAccountId: string | null;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  paypalEmail: string | null;
  venmoUsername: string | null;
  payoutMethod: "STRIPE" | "PAYPAL" | "VENMO";
  /** False when the method shown is only the default (vendor never picked one). */
  payoutMethodChosen: boolean;
  /** PayPal account verified by GramerBazaar → PayPal, Venmo and Pay Later offered on this vendor's products. */
  paypalVerified: boolean;
};

type Wallet = "PAYPAL" | "VENMO";

export function VendorPaymentInformation(props: PaymentInformationProps) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  /** Shown if the browser has not left the page shortly after the redirect (blocked navigation). */
  const [stripeUrl, setStripeUrl] = useState<string | null>(null);
  const [formData, setFormData] = useState<{ paypalEmail: string; venmoUsername: string; wallet: Wallet }>({
    paypalEmail: props.paypalEmail ?? "",
    venmoUsername: props.venmoUsername ?? "",
    wallet: props.payoutMethod === "VENMO" ? "VENMO" : "PAYPAL",
  });

  const runStripeAction = useCallback(async (action: "connect" | "manage" | "sync") => {
    setBusy(true);
    setError("");
    setStripeUrl(null);
    let redirecting = false;
    try {
      const response = await fetch("/api/vendor/stripe-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action })
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(stripeResponseError(body));
      if (action !== "sync") {
        const url = stripeRedirectUrl(body);
        if (!url) {
          console.error("Stripe onboarding: unexpected API response.", body);
          throw new Error("Stripe did not provide a secure payment page.");
        }
        // Keep the button in its "Opening Stripe…" state while the browser navigates away.
        redirecting = true;
        openStripe(url);
        // If navigation was blocked (pop-up / frame / extension), give the vendor a link to click.
        window.setTimeout(() => { setStripeUrl(url); setBusy(false); }, 1500);
        return;
      }
      setMessage(t("Stripe status refreshed. Verification may still be pending."));
      window.history.replaceState(null, "", window.location.pathname);
      router.refresh();
    } catch (caught) {
      console.error("Stripe payout setup failed.", caught);
      setError(caught instanceof Error ? caught.message : "We could not update your Stripe payment details.");
    } finally {
      if (!redirecting) setBusy(false);
    }
  }, [router, t]);

  // Back button from Stripe restores this page from the back/forward cache: re-enable the button.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) setBusy(false); };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  useEffect(() => {
    const connectionResult = new URLSearchParams(window.location.search).get("connect");
    if (connectionResult !== "complete") return;
    const timer = window.setTimeout(() => void runStripeAction("sync"), 0);
    return () => window.clearTimeout(timer);
  }, [runStripeAction]);

  const savePayPalVenmo = async () => {
    setError("");
    setMessage("");
    const paypalEmail = formData.paypalEmail.trim().toLowerCase();
    const venmoUsername = formData.venmoUsername.trim().replace(/^@/, "");
    if (paypalEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(paypalEmail)) {
      setError(t("Enter a valid PayPal email address."));
      return;
    }
    if (venmoUsername && !/^[a-zA-Z0-9_-]{5,30}$/.test(venmoUsername)) {
      setError(t("Venmo usernames are 5-30 letters, numbers, dashes or underscores."));
      return;
    }
    // Where PayPal-paid orders are paid out: Venmo only when chosen and a Venmo username is on file.
    const payoutMethod: "STRIPE" | "PAYPAL" | "VENMO" = formData.wallet === "VENMO" && venmoUsername ? "VENMO" : paypalEmail ? "PAYPAL" : "STRIPE";
    if (formData.wallet === "VENMO" && venmoUsername && !paypalEmail) {
      setError(t("A PayPal email is required to accept PayPal payments. Venmo payouts are sent through PayPal."));
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/vendor/payment-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paypalEmail, venmoUsername, payoutMethod }),
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(stripeResponseError(body));
      setFormData({ ...formData, paypalEmail, venmoUsername, wallet: payoutMethod === "VENMO" ? "VENMO" : "PAYPAL" });
      setMessage(t("Payment accounts saved."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save payment accounts.");
    } finally {
      setBusy(false);
    }
  };

  const connected = Boolean(props.maskedAccountId);
  const complete = props.detailsSubmitted && props.payoutsEnabled;
  const verification = complete ? "Completed" : props.detailsSubmitted ? "Pending" : "Not submitted";

  return <section className="vendor-payment-settings" aria-labelledby="vendor-payment-heading">
    <div>
      <span className="eyebrow">{t("Secure payouts")}</span>
      <h2 id="vendor-payment-heading">{t("Payment Accounts")}</h2>
      <p>{t("Customers can always pay for your products by card, Apple Pay or Google Pay. PayPal, Venmo and Pay Later are offered only once your PayPal account is verified (and, in a multi-seller cart, only if every seller supports PayPal). After delivery and the return window, your earnings (product amount − commission − affiliate commission + shipping the customer paid) are released on the same processor the customer used: card orders through Stripe Connect, PayPal orders through PayPal.")}</p>
    </div>

    <div className="vendor-payment-account" aria-labelledby="vendor-stripe-heading">
      <h3 id="vendor-stripe-heading">{t("Stripe Connect account")}{" "}<span className="badge">{t("Required")}</span></h3>
      {!connected && <p className="form-error" role="alert">{t("Connect Stripe to receive payouts. Payments for your orders cannot be released until Stripe Connect is set up.")}</p>}
      <p>{t("Bank account information, routing numbers, identity verification, and payout settings are managed securely by Stripe. GramerBazaar does not collect full bank account or routing numbers.")}</p>
      <div className="vendor-payment-status" role="status">
        <strong>{t("Stripe status:")}{" "}{connected ? t("Connected") : t("Not connected")}</strong>
        <span>{t("Payouts enabled:")}{" "}{props.payoutsEnabled ? t("Yes") : t("No")}</span>
        <span>{t("Verification:")}{" "}{verification}</span>
        {props.maskedAccountId && <span>{t("Stripe account ID:")}{" "}{props.maskedAccountId}</span>}
      </div>
      <button className="button-primary" type="button" disabled={busy} onClick={() => void runStripeAction(complete ? "manage" : "connect")}>
        {busy ? t("Opening Stripe…") : complete ? t("Manage Stripe Account") : connected ? t("Continue Stripe onboarding") : t("Connect with Stripe")}
      </button>
      {stripeUrl && <p role="status">{t("Stripe did not open automatically.")}{" "}<a className="button-outline" href={stripeUrl} target="_top" rel="noopener">{t("Continue to Stripe")}</a></p>}
    </div>

    <form className="vendor-payment-account" aria-labelledby="vendor-wallets-heading" onSubmit={(event) => { event.preventDefault(); void savePayPalVenmo(); }} noValidate>
      <h3 id="vendor-wallets-heading">{t("PayPal & Venmo")}{" "}<span className="badge">{t("Optional")}</span></h3>
      <p>{t("Add a PayPal email to let customers pay for your products with PayPal, Venmo and Pay Later. Leave a field empty and save to remove that account.")}</p>
      <div className="vendor-payment-status" role="status">
        <strong>{t("PayPal checkout:")}{" "}{props.paypalEmail && props.paypalVerified ? t("Enabled (PayPal verified)") : props.paypalEmail ? t("Pending verification by GramerBazaar") : t("Not available — no PayPal account")}</strong>
        {props.paypalEmail && !props.paypalVerified && <span>{t("Changing your PayPal email requires verification again.")}</span>}
      </div>
      <div className="form-field">
        <label htmlFor="vendor-paypal-email">{t("PayPal email")}</label>
        <input
          id="vendor-paypal-email"
          name="paypalEmail"
          type="email"
          inputMode="email"
          autoComplete="email"
          maxLength={254}
          value={formData.paypalEmail}
          onChange={(event) => setFormData({ ...formData, paypalEmail: event.target.value })}
          placeholder={t("you@example.com")}
        />
        <small>{props.paypalEmail ? `On file: ${props.paypalEmail}` : t("Optional.")}</small>
      </div>
      <div className="form-field">
        <label htmlFor="vendor-venmo-username">{t("Venmo username")}</label>
        <input
          id="vendor-venmo-username"
          name="venmoUsername"
          type="text"
          autoComplete="off"
          maxLength={31}
          value={formData.venmoUsername}
          onChange={(event) => setFormData({ ...formData, venmoUsername: event.target.value })}
          placeholder={t("@username")}
        />
        <small>{props.venmoUsername ? `On file: @${props.venmoUsername}` : t("Optional.")}</small>
      </div>
      {formData.paypalEmail.trim() && formData.venmoUsername.trim() && <div className="form-field">
        <label htmlFor="vendor-paypal-wallet">{t("Send payouts for PayPal orders to")}</label>
        <select id="vendor-paypal-wallet" value={formData.wallet} onChange={(event) => setFormData({ ...formData, wallet: event.target.value === "VENMO" ? "VENMO" : "PAYPAL" })}>
          <option value="PAYPAL">{t("PayPal email")}</option>
          <option value="VENMO">{t("Venmo username")}</option>
        </select>
      </div>}
      <button className="button-primary" type="submit" disabled={busy}>
        {busy ? t("Saving…") : t("Save payout settings")}
      </button>
    </form>
    {error && <p className="form-error" role="alert">{t(error)}</p>}
    {message && <p className="form-success" role="status">{t(message)}</p>}
  </section>;
}
