"use client";

import { TrackEvent } from "@/components/TrackEvent";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { useCart } from "@/components/CartProvider";
import { isShippingTier, selectedDeliveryOption, TIER_INFO } from "@/lib/delivery-options";
import { formatCurrency } from "@/lib/currency";
import { LoadingSkeleton } from "@/components/LoadingSkeleton";
import { AddressRegionFields } from "@/components/AddressRegionFields";
import { ShippingIncludedBadge } from "@/components/ShippingIncludedBadge";
import { PayLaterMessage, PayPalCheckout, PayPalProvider, type PayPalPublicConfig } from "@/components/payments/PayPalCheckout";
import { PaymentMethodMark } from "@/components/PaymentMethodMark";
import { AddressAutocomplete } from "@/components/AddressAutocomplete";
import { PAYPAL_UNAVAILABLE_MESSAGE, usePayPalAvailability } from "@/components/usePayPalAvailability";
import { MARKET_COUNTRY } from "@/lib/market";
import { useI18n } from "@/components/I18nProvider";
import { BD_PHONE_PLACEHOLDER, formatBdMobile } from "@/lib/phone";
import { couponDiscount } from "@/lib/coupons";

type CheckoutPaymentMethod = "STRIPE" | "PAYPAL" | "VENMO" | "PAYLATER" | "CASH_ON_DELIVERY";
type WalletMethod = "PAYPAL" | "VENMO" | "PAYLATER";
const isWallet = (method: CheckoutPaymentMethod): method is WalletMethod => method === "PAYPAL" || method === "VENMO" || method === "PAYLATER";
const walletName: Record<WalletMethod, string> = { PAYPAL: "PayPal", VENMO: "Venmo", PAYLATER: "PayPal Pay Later" };

type ShippingQuoteState =
  | { status: "loading" }
  | { status: "ready"; shipping: number; tax: number; free: string[]; paid: string[] }
  | { status: "address"; message: string; paid: string[] }
  | { status: "error"; message: string; paid: string[]; blocked: string[] };

const paymentOptions: Array<{ value: CheckoutPaymentMethod; label: string; hint: string }> = [
  { value: "STRIPE", label: "Card, Apple Pay or Google Pay", hint: "Secure Stripe checkout — Apple Pay and Google Pay appear on supported devices" },
  { value: "PAYPAL", label: "PayPal", hint: "Pay with your PayPal balance, bank or card" },
  { value: "VENMO", label: "Venmo", hint: "Pay with the Venmo app (US)" },
  { value: "PAYLATER", label: "Pay Later", hint: "Pay in 4 or monthly with PayPal (subject to approval)" },
  { value: "CASH_ON_DELIVERY", label: "Cash on delivery", hint: "Pay the courier when your order arrives" }
];

export type CheckoutAddress = {
  recipientName: string;
  phone: string;
  addressLine: string;
  addressLine2: string;
  city: string;
  state: string;
  district: string;
  postalCode: string;
  country: string;
};

export function CheckoutForm({ paymentCancelled = false, initialAddress, paypal = null, enabledMethods = ["STRIPE"] }: {
  paymentCancelled?: boolean;
  initialAddress?: CheckoutAddress;
  paypal?: PayPalPublicConfig | null;
  /** Globally enabled customer payment methods (server-side switches). */
  enabledMethods?: CheckoutPaymentMethod[];
}) {
  const { t } = useI18n();
  const { data: session, status } = useSession();
  const { items, clearCart, setShippingTier, ready: cartReady, error: cartError } = useCart();
  // PayPal / Venmo / Pay Later only when every vendor in the cart has a verified PayPal account.
  const paypalAvailability = usePayPalAvailability(items.map((item) => item.product.id));
  const paypalSupported = paypalAvailability.status === "ready" && paypalAvailability.paypal;
  const paypalUnsupportedIds = new Set(paypalAvailability.status === "ready" ? paypalAvailability.unsupportedProductIds : []);
  const paypalConfigured = Boolean(paypal) && paymentOptions.some((option) => isWallet(option.value) && enabledMethods.includes(option.value));
  const availableOptions = paymentOptions.filter((option) => enabledMethods.includes(option.value) && (!isWallet(option.value) || (paypal && paypalSupported)));
  const router = useRouter();
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [chosenMethod, setPaymentMethod] = useState<CheckoutPaymentMethod>(() => availableOptions[0]?.value ?? "STRIPE");
  // If the chosen method is no longer offered (e.g. a vendor without PayPal was added), fall back.
  const paymentMethod: CheckoutPaymentMethod = availableOptions.some((option) => option.value === chosenMethod) ? chosenMethod : availableOptions[0]?.value ?? "STRIPE";
  const [notice, setNotice] = useState("");
  const [sameBilling, setSameBilling] = useState(true);
  const formRef = useRef<HTMLFormElement>(null);
  const quoteRequest = useRef(0);
  const quoteTimer = useRef<number | undefined>(undefined);
  const [quote, setQuote] = useState<ShippingQuoteState>({ status: "loading" });
  // Guest checkout: no account, password or email verification.
  const [guestMode, setGuestMode] = useState(false);
  const [errorCode, setErrorCode] = useState("");
  const walletOrderUrl = useRef<string | null>(null);
  const signedIn = Boolean(session?.user);
  const canCheckout = signedIn || guestMode;

  const subtotal = items.reduce((sum, item) => {
    const option = item.product.variantInventory?.find((variant) => variant.id === item.variant);
    const unitPrice = item.product.price + (option?.priceAdjustment ?? 0);
    return sum + unitPrice * item.quantity;
  }, 0);
  const itemsKey = JSON.stringify(items.map(({ product, quantity, variant, shippingTier }) => [product.id, quantity, variant ?? "", shippingTier ?? ""]));
  const shippingCost = quote.status === "ready" ? quote.shipping : 0;
  const tax = quote.status === "ready" ? quote.tax : 0;
  // Admin → Coupon: preview here; the server recalculates the discount when the order is placed.
  const [couponInput, setCouponInput] = useState("");
  const [coupon, setCoupon] = useState<{ code: string; percent: number } | null>(null);
  const [couponError, setCouponError] = useState("");
  const [couponBusy, setCouponBusy] = useState(false);
  const { discountAmount, finalTotal: total } = coupon ? couponDiscount(subtotal + shippingCost + tax, coupon.percent) : { discountAmount: 0, finalTotal: subtotal + shippingCost + tax };
  async function applyCoupon() {
    const code = couponInput.trim();
    setCouponError("");
    if (!code) { setCouponError("Enter a coupon code."); return; }
    setCouponBusy(true);
    try {
      const response = await fetch("/api/checkout/coupon", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const body = await response.json().catch(() => null) as { coupon?: { code: string; percent: number }; error?: string } | null;
      if (!response.ok || !body?.coupon) { setCoupon(null); setCouponError(body?.error ?? "This coupon code is not valid."); return; }
      setCoupon(body.coupon);
      setCouponInput(body.coupon.code);
    } catch {
      setCouponError("We could not check the coupon. Please try again.");
    } finally { setCouponBusy(false); }
  }
  const paidShippingIds = quote.status === "loading" ? [] : quote.paid;
  const needsShippingAddress = paidShippingIds.length > 0;
  const blockedIds = new Set(quote.status === "error" ? quote.blocked : []);
  const freeShippingIds = new Set(quote.status === "ready" ? quote.free : items.filter((item) => item.product.shippingIncluded === true).map((item) => item.product.id));

  /** Ask the server for shipping; the same rules run again when the order is placed. */
  const requestQuote = useCallback(async () => {
    const form = formRef.current;
    if (!form || !items.length) return;
    const requestId = ++quoteRequest.current;
    const fields = new FormData(form);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    setQuote({ status: "loading" });
    try {
      const response = await fetch("/api/checkout/shipping-quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: items.map(({ product, quantity, variant, shippingTier }) => ({ productId: product.id, quantity, ...(variant ? { variant } : {}), ...(shippingTier ? { shippingTier } : {}) })),
          recipientName: text("recipientName"),
          phone: text("phone"),
          addressLine: text("addressLine"),
          addressLine2: text("addressLine2"),
          city: text("city"),
          state: text("state"),
          district: text("district"),
          postalCode: text("postalCode"),
          country: text("country") || MARKET_COUNTRY
        })
      });
      const body = await response.json().catch(() => null) as Record<string, unknown> | null;
      if (requestId !== quoteRequest.current) return;
      const paid = Array.isArray(body?.paidShippingProductIds) ? body.paidShippingProductIds as string[] : [];
      if (response.ok && body && typeof body.shipping === "number") {
        setQuote({ status: "ready", shipping: body.shipping, tax: typeof body.tax === "number" ? body.tax : 0, free: (body.freeShippingProductIds as string[]) ?? [], paid });
      } else if (body?.code === "ADDRESS_INCOMPLETE") {
        setQuote({ status: "address", message: String(body.error), paid });
      } else {
        setQuote({
          status: "error",
          message: typeof body?.error === "string" ? body.error : "Unable to calculate shipping for this item. Please try again later.",
          paid,
          blocked: Array.isArray(body?.productIds) ? body.productIds as string[] : []
        });
      }
    } catch {
      if (requestId === quoteRequest.current) setQuote({ status: "error", message: "Unable to calculate shipping for this item. Please try again later.", paid: [], blocked: [] });
    }
  }, [items]);

  function scheduleQuote() {
    window.clearTimeout(quoteTimer.current);
    quoteTimer.current = window.setTimeout(() => { void requestQuote(); }, 700);
  }

  // Quote on load (saved address) and whenever the cart changes.
  useEffect(() => {
    if (!cartReady || !canCheckout || !items.length) return;
    void requestQuote();
    return () => window.clearTimeout(quoteTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartReady, canCheckout, itemsKey]);

  function onAddressChange(event: FormEvent<HTMLFormElement>) {
    const name = (event.target as HTMLInputElement).name;
    if (["addressLine", "addressLine2", "city", "state", "postalCode", "country"].includes(name)) scheduleQuote();
  }

  /**
   * Submit the current form. Card / cash orders go to /api/checkout; PayPal, Venmo and Pay Later go to
   * /api/paypal/create-order (same checkout logic, returns the PayPal order id).
   */
  async function postCheckout(form: HTMLFormElement) {
    const fields = new FormData(form);
    const response = await fetch(isWallet(paymentMethod) ? "/api/paypal/create-order" : "/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: items.map(({ product, quantity, variant, shippingTier }) => ({ productId: product.id, quantity, ...(variant ? { variant } : {}), ...(shippingTier ? { shippingTier } : {}) })),
        recipientName: fields.get("recipientName"),
        phone: fields.get("phone"),
        addressLine: fields.get("addressLine"),
        addressLine2: fields.get("addressLine2"),
        city: fields.get("city"),
        state: fields.get("state"),
        district: fields.get("district") || "",
        ...(!sameBilling ? { billingAddress: {
          name: fields.get("billingName"),
          addressLine: fields.get("billingAddressLine"),
          addressLine2: fields.get("billingAddressLine2"),
          city: fields.get("billingCity"),
          state: fields.get("billingState") || "",
          district: fields.get("billingDistrict") || "",
          postalCode: fields.get("billingPostalCode"),
          country: fields.get("billingCountry")
        } } : {}),
        country: fields.get("country"),
        postalCode: fields.get("postalCode"),
        orderNotes: fields.get("orderNotes"),
        paymentMethod,
        ...(coupon ? { couponCode: coupon.code } : {}),
        ...(!signedIn && guestMode ? { guest: {
          name: fields.get("recipientName"),
          email: fields.get("guestEmail"),
          phone: fields.get("phone"),
          createAccount: fields.get("guestCreateAccount") === "on"
        } } : {})
      })
    });
    const isJson = response.headers.get("content-type")?.toLowerCase().includes("application/json");
    const body: unknown = isJson ? await response.json().catch(() => null) : null;
    return { response, body };
  }

  function checkoutErrorMessage(status: number, body: unknown) {
    const record = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
    const message = typeof record.error === "string"
      ? record.error
      : status === 504 || status === 502
        ? `The server took too long to respond (HTTP ${status}). Check Orders before trying again so you are not charged twice.`
        : `We could not place the order (HTTP ${status}). Please try again.`;
    if (record.detail) console.error("Checkout error detail:", record.code, record.detail, record.stack);
    setErrorCode(typeof record.code === "string" ? record.code : "");
    if (record.code === "INVALID_COUPON") { setCoupon(null); setCouponError(typeof record.error === "string" ? record.error : "This coupon code is not valid."); }
    return typeof record.detail === "string" ? `${message} — ${record.detail}` : message;
  }

  /** Runs when the PayPal/Venmo button is clicked, before the popup opens. */
  function validateForWallet() {
    setError("");
    setNotice("");
    const form = formRef.current;
    if (!form) return "Checkout is not ready yet.";
    if (!form.checkValidity()) {
      form.reportValidity();
      return "Complete your delivery details before paying.";
    }
    if (quote.status !== "ready") return quote.status === "loading" ? "Shipping is still being calculated. Please wait a moment." : quote.message;
    return null;
  }

  async function createWalletOrder() {
    const form = formRef.current;
    if (!form) throw new Error("Checkout is not ready yet.");
    const { response, body } = await postCheckout(form);
    if (!response.ok) throw new Error(checkoutErrorMessage(response.status, body));
    const record = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
    if (typeof record.orderId !== "string" || typeof record.paypalOrderId !== "string") {
      throw new Error("PayPal checkout did not start. Please try again.");
    }
    walletOrderUrl.current = typeof record.orderUrl === "string" ? record.orderUrl : null;
    return { orderId: record.orderId, paypalOrderId: record.paypalOrderId, ...(typeof record.guestToken === "string" ? { guestToken: record.guestToken } : {}) };
  }

  async function finishWalletOrder(pendingConfirmation: boolean) {
    await clearCart();
    const guestUrl = walletOrderUrl.current;
    router.push(guestUrl ? `${guestUrl}${pendingConfirmation ? "&payment=pending" : ""}` : pendingConfirmation ? "/orders?placed=1&payment=pending" : "/orders?placed=1");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCheckout) return;
    if (isWallet(paymentMethod)) {
      setError(`Use the ${walletName[paymentMethod]} button below to pay.`);
      return;
    }
    if (quote.status !== "ready") {
      setError(quote.status === "loading" ? "Shipping is still being calculated. Please wait a moment." : quote.message);
      return;
    }
    setSubmitting(true);
    setError("");
    setErrorCode("");
    try {
      const { response, body } = await postCheckout(event.currentTarget);
      if (!response.ok) throw new Error(checkoutErrorMessage(response.status, body));
      if (paymentMethod === "STRIPE") {
        if (typeof body !== "object" || body === null || !("checkoutUrl" in body) || typeof body.checkoutUrl !== "string") {
          throw new Error("Stripe Checkout did not return a payment link.");
        }
        window.location.assign(body.checkoutUrl);
        return;
      }
      await clearCart();
      const record = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
      router.push(typeof record.orderUrl === "string" ? record.orderUrl : "/orders?placed=1");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We could not place the order. Please try again.");
      void requestQuote();
    } finally {
      setSubmitting(false);
    }
  }

  if (status === "loading") return <LoadingSkeleton type="checkout" />;
  if (!cartReady) return <LoadingSkeleton type="checkout" />;
  if (!items.length) return <main className="subpage"><div className="empty-state">{t("Your bag is empty. Add a few finds before checkout.")}</div></main>;
  // Signed out: choose Sign in or Continue as Guest (no account needed).
  if (!signedIn && !guestMode) return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Almost yours")}</span>
    <h1>{t("How would you like to check out?")}</h1>
    <div className="checkout-entry" style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", maxWidth: 760 }}>
      <section className="form-card" style={{ margin: 0 }}>
        <h2 style={{ marginTop: 0 }}>{t("Sign in")}</h2>
        <p>{t("Use your saved addresses and see every order in your account.")}</p>
        <button type="button" className="button-outline" style={{ width: "100%" }} onClick={() => signIn(undefined, { callbackUrl: "/checkout" })}>{t("Sign in")}</button>
      </section>
      <section className="form-card" style={{ margin: 0 }}>
        <h2 style={{ marginTop: 0 }}>{t("Continue as guest")}</h2>
        <p>{t("No account or password needed. We'll email your order confirmation and tracking updates.")}</p>
        <button type="button" className="button-primary" style={{ width: "100%" }} onClick={() => setGuestMode(true)}>{t("Continue as guest")}</button>
      </section>
    </div>
  </main>;

  const page = <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Almost yours")}</span>
    <h1>{t("Delivery details")}</h1>
    <TrackEvent type="CHECKOUT_STARTED" />
    <p className="subpage-lead">{paypalSupported ? t("Pay securely by card, Apple Pay, Google Pay, PayPal, Venmo or Pay Later.") : t("Pay securely by card, Apple Pay or Google Pay.")}</p>
    {paymentCancelled && <div className="notice">{t("Checkout was cancelled. Your order is held for up to one hour while you decide what to do next.")}</div>}
    <div className="cart-layout">
      <form ref={formRef} className="form-card" style={{ width: "100%", margin: 0 }} onSubmit={submit} onChange={onAddressChange}>
        {error && <div role="alert" className="form-error">{t(error)}</div>}
        {notice && <div role="status" className="notice">{t(notice)}</div>}
        {cartError && <div role="alert" className="form-error">{cartError}</div>}
        {errorCode === "ACCOUNT_EXISTS" && <p className="notice"><button type="button" className="button-outline" onClick={() => signIn(undefined, { callbackUrl: "/checkout" })}>{t("Sign in")}</button> <a href="/forgot-password">{t("Forgot password?")}</a></p>}
        {!signedIn && <p className="notice" style={{ marginTop: 0 }}>{t("Checking out as a guest.")}{" "}<button type="button" className="link-button" style={{ background: "none", border: 0, padding: 0, color: "var(--primary-dark)", textDecoration: "underline", cursor: "pointer", font: "inherit" }} onClick={() => signIn(undefined, { callbackUrl: "/checkout" })}>{t("Sign in instead")}</button></p>}
        <div className="form-field"><label htmlFor="recipientName">{t("Full name")}{!signedIn && " *"}</label><input id="recipientName" name="recipientName" defaultValue={initialAddress?.recipientName} autoComplete="name" required minLength={2} maxLength={100} /></div>
        {!signedIn && <div className="form-field"><label htmlFor="guestEmail">{t("Email address *")}</label><input id="guestEmail" name="guestEmail" type="email" inputMode="email" autoComplete="email" required maxLength={254} /><small>{t("For your order confirmation, shipping, delivery, refund and return updates. Only GramerBazaar sees it — never the seller.")}</small></div>}
        <div className="form-field"><label htmlFor="phone">{signedIn ? t("Mobile number (optional)") : t("Mobile number *")}</label><input id="phone" name="phone" type="tel" inputMode="tel" placeholder={BD_PHONE_PLACEHOLDER} defaultValue={formatBdMobile(initialAddress?.phone)} autoComplete="tel" maxLength={30} required={!signedIn} minLength={signedIn ? undefined : 10} />{!signedIn && <small>{t("For delivery help and order issues. Only GramerBazaar sees it — never the seller.")}</small>}</div>
        <div className="form-field"><label htmlFor="addressLine">{t("Street address")}{!signedIn && " *"}</label><AddressAutocomplete id="addressLine" name="addressLine" defaultValue={initialAddress?.addressLine} required minLength={5} maxLength={250} /></div>
        <div className="form-field"><label htmlFor="addressLine2">{t("Apartment, suite, etc. (optional)")}</label><input id="addressLine2" name="addressLine2" defaultValue={initialAddress?.addressLine2} autoComplete="address-line2" maxLength={250} /></div>
        <div className="form-field"><label htmlFor="city">{t("City")}{!signedIn && " *"}</label><input id="city" name="city" defaultValue={initialAddress?.city} autoComplete="address-level2" required minLength={2} maxLength={100} /></div>
        {/* Guests: a complete shipping address (division + district) is required — there is no saved address to fall back on. */}
        <AddressRegionFields initialCountry={initialAddress?.country} initialState={initialAddress?.state} initialDistrict={initialAddress?.district} stateRequired={!signedIn} />
        <div className="form-field"><label htmlFor="postalCode">{t("Postal code (optional)")}</label><input id="postalCode" name="postalCode" defaultValue={initialAddress?.postalCode} autoComplete="postal-code" inputMode="numeric" maxLength={20} /></div>
        <fieldset className="form-field"><legend>{t("Billing address")}</legend>
          <label><input type="checkbox" checked={sameBilling} onChange={(event) => setSameBilling(event.target.checked)} />{" "}{t("Same as shipping address")}</label>
          {!sameBilling && <>
            <div className="form-field"><label htmlFor="billing-name">{t("Full name")}</label><input id="billing-name" name="billingName" required minLength={2} maxLength={100} autoComplete="billing name" /></div>
            <div className="form-field"><label htmlFor="billing-line">{t("Street address")}</label><AddressAutocomplete id="billing-line" name="billingAddressLine" required minLength={5} maxLength={250} fields={{ addressLine2: "billingAddressLine2", city: "billingCity", state: "billingState", district: "billingDistrict", postalCode: "billingPostalCode", country: "billingCountry" }} /></div>
            <div className="form-field"><label htmlFor="billing-line2">{t("Apartment, suite, etc. (optional)")}</label><input id="billing-line2" name="billingAddressLine2" maxLength={250} autoComplete="billing address-line2" /></div>
            <div className="form-field"><label htmlFor="billing-city">{t("City")}</label><input id="billing-city" name="billingCity" required minLength={2} maxLength={100} autoComplete="billing address-level2" /></div>
            <AddressRegionFields countryName="billingCountry" stateName="billingState" districtName="billingDistrict" />
            <div className="form-field"><label htmlFor="billing-postal">{t("Postal code (optional)")}</label><input id="billing-postal" name="billingPostalCode" maxLength={20} autoComplete="billing postal-code" /></div>
          </>}
        </fieldset>
        <div className="form-field"><label htmlFor="orderNotes">{t("Order notes (optional)")}</label><textarea id="orderNotes" name="orderNotes" rows={3} maxLength={1000} /></div>
        {!signedIn && <div className="form-field"><label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontWeight: 400 }}><input type="checkbox" name="guestCreateAccount" style={{ width: 20, height: 20, marginTop: 2 }} /><span><strong>{t("Create account after purchase")}</strong><br /><small>{t("We'll email you a link to set a password. Your orders will be saved to your new account.")}</small></span></label></div>}
        <fieldset className="form-field checkout-payment-methods"><legend>{t("Select payment method")}</legend>
          {!availableOptions.length && <p className="form-error" role="alert">{t("Online payment is temporarily unavailable. Please try again later.")}</p>}
          {paypalConfigured && paypalAvailability.status === "ready" && !paypalAvailability.paypal && <p className="notice" role="status">{PAYPAL_UNAVAILABLE_MESSAGE}</p>}
          <div className="checkout-payment-options">
            {availableOptions.map((option) => <label key={option.value} className={`checkout-payment-option${paymentMethod === option.value ? " is-selected" : ""}`}>
              <input type="radio" name="paymentMethodChoice" value={option.value} checked={paymentMethod === option.value} onChange={() => { setPaymentMethod(option.value); setError(""); setNotice(""); }} />
              <span className="checkout-payment-text">
                <strong>{t(option.label)}</strong>
                <small>{t(option.hint)}</small>
              </span>
              <PaymentMethodMark method={option.value} />
            </label>)}
          </div>
          {paymentMethod === "PAYLATER" && quote.status === "ready" && <PayLaterMessage amount={total} />}
        </fieldset>
        {isWallet(paymentMethod) && paypal
          ? quote.status === "ready"
            ? <PayPalCheckout
              key={paymentMethod}
              funding={paymentMethod}
              validate={validateForWallet}
              createOrder={createWalletOrder}
              onPaid={() => void finishWalletOrder(false)}
              onPending={() => void finishWalletOrder(true)}
              onCancelled={() => { setNotice("Payment was cancelled. Your items were returned to your bag — you can try again or pick another method."); void requestQuote(); }}
              onError={(message) => { setError(message); void requestQuote(); }}
            />
            : <button className="button-primary" type="button" disabled>{quote.status === "loading" ? t("Calculating shipping…") : t("Enter a deliverable address to continue")}</button>
          : <button className="button-primary" disabled={submitting || quote.status !== "ready" || !availableOptions.some((option) => option.value === paymentMethod)}>{submitting ? t("Preparing checkout…") : paymentMethod === "STRIPE" ? t("Continue to secure card payment") : t("Place cash-on-delivery order")}</button>}
      </form>
      <aside className="summary-card">
        <h2>{t("Your order")}</h2>
        {items.map((item) => {
          const option = item.product.variantInventory?.find((variant) => variant.id === item.variant);
          const unitPrice = item.product.price + (option?.priceAdjustment ?? 0);
          return <div className="summary-line" key={`${item.product.id}:${item.variant ?? ""}`} style={{ alignItems: "flex-start" }}>
            <span style={{ display: "grid", gap: "0.25rem" }}>
              <span>{item.product.name} × {t.num(item.quantity)}{item.product.dimensions && <small className="item-dimensions">{t("Product size")}: {t.digits(item.product.dimensions)}</small>}</span>
              {freeShippingIds.has(item.product.id) && !item.product.deliveryOptions?.length && <ShippingIncludedBadge label={t("Free Shipping")} />}
              {(() => {
                const options = item.product.deliveryOptions ?? [];
                const delivery = selectedDeliveryOption(options, item.shippingTier);
                if (!delivery) return null;
                return <label style={{ display: "grid", gap: 2, fontSize: "0.8rem" }}>
                  <span>{t("Delivery option")}</span>
                  <select value={delivery.tier} onChange={(event) => { if (isShippingTier(event.target.value)) setShippingTier(item.product.id, event.target.value); }}>
                    {options.map((option) => <option key={option.tier} value={option.tier}>{`${TIER_INFO[option.tier].icon} ${t(TIER_INFO[option.tier].label)} (${t.digits(option.deliveryDaysMin)}–${t.digits(option.deliveryDaysMax)} ${t("days")}) · ${t.money(option.feeBdt)}`}</option>)}
                  </select>
                </label>;
              })()}
              {blockedIds.has(item.product.id) && <small style={{ color: "#b42318", fontWeight: 600 }}>{t("Cannot be shipped. Contact the seller or remove it from your bag.")}</small>}
              {paypalConfigured && paypalUnsupportedIds.has(item.product.id) && <small style={{ color: "#6b7280" }}>{t("Seller does not accept PayPal")}</small>}
            </span>
            <strong>{t.money(unitPrice * item.quantity)}</strong>
          </div>;
        })}
        <hr />
        <div className="summary-line"><span>{t("Subtotal")}</span><strong>{t.money(subtotal)}</strong></div>
        <div className="summary-line">
          <span>{t("Shipping")}</span>
          <strong aria-live="polite">
            {quote.status === "loading" ? t("Calculating…")
              : quote.status === "ready" ? (quote.shipping > 0 ? t.money(quote.shipping) : t("Free"))
              : quote.status === "address" ? t("Enter address")
              : t("Unavailable")}
          </strong>
        </div>
        {(quote.status === "address" || quote.status === "error") && <p role="alert" className="form-error" style={{ marginTop: 0 }}>{t(quote.message)}</p>}
        {tax > 0 && <div className="summary-line"><span>{t("Tax")}</span><strong>{t.money(tax)}</strong></div>}
        <div className="checkout-coupon">
          <label htmlFor="couponCode">{t("Coupon Code")}</label>
          <div className="checkout-coupon-row">
            <input id="couponCode" value={couponInput} maxLength={40} autoComplete="off" onChange={(event) => { setCouponInput(event.target.value); setCouponError(""); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void applyCoupon(); } }} />
            <button type="button" className="button-outline" onClick={() => void applyCoupon()} disabled={couponBusy}>{couponBusy ? t("Checking…") : t("Apply Coupon")}</button>
          </div>
          {couponError && <p role="alert" className="form-error" style={{ margin: "6px 0 0" }}>{t(couponError)}</p>}
          {coupon && <p className="checkout-coupon-ok" role="status">{t("Coupon {code} applied: {percent}% off", { code: coupon.code, percent: t.digits(String(coupon.percent)) })} <button type="button" className="link-button" onClick={() => { setCoupon(null); setCouponInput(""); }}>{t("Remove")}</button></p>}
        </div>
        {coupon && <div className="summary-line checkout-discount-line"><span>{t("Coupon discount")} ({t.digits(String(coupon.percent))}%)</span><strong>−{t.money(discountAmount)}</strong></div>}
        <div className="summary-line summary-total"><span>{t("Order Total")}</span><strong>{quote.status === "ready" ? t.money(total) : "—"}</strong></div>
        <div className="notice">{paymentMethod === "STRIPE"
          ? t("Your order is held for up to one hour while you complete secure Stripe Checkout.")
          : isWallet(paymentMethod)
            ? `Your order is confirmed only after ${walletName[paymentMethod]} approves the payment.`
            : t("Your order is reserved after successful placement.")}</div>
      </aside>
    </div>
  </main>;
  // One PayPal SDK load for the logos, Pay Later message and buttons.
  return paypal ? <PayPalProvider config={paypal}>{page}</PayPalProvider> : page;
}
