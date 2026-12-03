"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { FUNDING, PayPalButtons, PayPalMarks, PayPalMessages, PayPalScriptProvider, usePayPalScriptReducer } from "@paypal/react-paypal-js";
import { MARKET_CURRENCY } from "@/lib/market";
import { useI18n } from "@/components/I18nProvider";

/**
 * PayPal checkout with @paypal/react-paypal-js: PayPal, Venmo and PayPal Pay Later buttons.
 *
 *   createOrder → your callback creates the PENDING order + PayPal order on the server
 *                 (POST /api/paypal/create-order) and returns { orderId, paypalOrderId }
 *   onApprove   → POST /api/paypal/capture-order: the server captures with PAYPAL_CLIENT_SECRET,
 *                 verifies amount / currency / order id, then marks the order PAID
 *   onCancel / onError → POST /api/paypal/cancel-order releases the reserved stock (only if unpaid)
 *
 * The browser never marks an order paid.
 */

export type PayPalPublicConfig = { clientId: string; environment: "live" | "sandbox" };
export type PayPalFunding = "PAYPAL" | "VENMO" | "PAYLATER";
/** guestToken: present for guest checkout — proves the buyer when confirming/cancelling without an account. */
export type CreatedPayPalOrder = { orderId: string; paypalOrderId: string; guestToken?: string };

const fundingNames: Record<PayPalFunding, string> = { PAYPAL: "PayPal", VENMO: "Venmo", PAYLATER: "Pay Later" };
const fundingSources: Record<PayPalFunding, (typeof FUNDING)[keyof typeof FUNDING]> = {
  PAYPAL: FUNDING.PAYPAL,
  VENMO: FUNDING.VENMO,
  PAYLATER: FUNDING.PAYLATER
};

/** Loads the PayPal JS SDK once for everything inside (buttons, logos, Pay Later messages). */
export function PayPalProvider({ config, children }: { config: PayPalPublicConfig; children: ReactNode }) {
  return <PayPalScriptProvider options={{
    clientId: config.clientId,
    currency: MARKET_CURRENCY,
    intent: "capture",
    components: "buttons,marks,messages",
    enableFunding: "venmo,paylater",
    // Lets the sandbox show Venmo / Pay Later outside the US; not allowed (or needed) in production.
    ...(config.environment === "sandbox" ? { buyerCountry: "US" } : {})
  }}>
    {children}
  </PayPalScriptProvider>;
}

/** Official PayPal / Venmo / Pay Later logo (falls back to text until the SDK has loaded). */
export function PayPalFundingMark({ funding }: { funding: PayPalFunding }) {
  const [{ isResolved }] = usePayPalScriptReducer();
  return <span className="payment-mark payment-mark-wallet" aria-hidden="true">
    {isResolved
      ? <PayPalMarks fundingSource={fundingSources[funding]} className="payment-mark-sdk" />
      : <span className={`wallet-mark ${funding === "VENMO" ? "wallet-mark-venmo" : "wallet-mark-paypal"}`}>{funding === "VENMO" ? "venmo" : funding === "PAYLATER" ? "Pay Later" : "PayPal"}</span>}
  </span>;
}

/** "Pay in 4" / monthly-payment message for the current total (shown only when PayPal offers it). */
export function PayLaterMessage({ amount }: { amount: number }) {
  const [{ isResolved }] = usePayPalScriptReducer();
  if (!isResolved || amount <= 0) return null;
  return <PayPalMessages amount={amount.toFixed(2)} placement="payment" style={{ layout: "text", text: { size: 12 } }} />;
}

async function postJson(url: string, body: unknown) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json: unknown = await response.json().catch(() => null);
  const record = typeof json === "object" && json !== null ? json as Record<string, unknown> : {};
  return { ok: response.ok, status: response.status, body: record };
}

type Props = {
  funding: PayPalFunding;
  /** Return an error message to stop the popup from opening (e.g. incomplete address), or null. */
  validate: () => string | null;
  /** Create the order on the server (POST /api/paypal/create-order). Throw with a customer-facing message. */
  createOrder: () => Promise<CreatedPayPalOrder>;
  onPaid: (orderId: string) => void;
  onPending: (orderId: string) => void;
  onCancelled: () => void;
  onError: (message: string) => void;
  disabled?: boolean;
};

export function PayPalCheckout(props: Props) {
  const { t } = useI18n();
  const [{ isPending, isRejected }] = usePayPalScriptReducer();
  // The SDK keeps the callbacks from its first render; read the latest props through a ref.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  const pending = useRef<CreatedPayPalOrder | null>(null);
  const createError = useRef<string | null>(null);
  const name = fundingNames[props.funding];

  async function release() {
    const order = pending.current;
    pending.current = null;
    if (order) await postJson("/api/paypal/cancel-order", order).catch(() => null);
  }

  if (isRejected) return <p className="form-error" role="alert">{t("PayPal could not be loaded. Disable content blockers or choose another payment method.")}</p>;

  return <div className="paypal-checkout" aria-busy={isPending}>
    {isPending && <p className="paypal-checkout-status">{t("Loading")}{" "}{name}…</p>}
    <PayPalButtons
      fundingSource={fundingSources[props.funding]}
      forceReRender={[props.funding]}
      disabled={props.disabled}
      style={{ layout: "vertical", shape: "rect", height: 45, ...(props.funding === "PAYPAL" ? { color: "gold", label: "pay" } : {}) }}
      onClick={(_data, actions) => {
        const problem = latest.current.validate();
        if (problem) {
          latest.current.onError(problem);
          return actions.reject();
        }
        return actions.resolve();
      }}
      createOrder={async () => {
        createError.current = null;
        try {
          const created = await latest.current.createOrder();
          pending.current = created;
          return created.paypalOrderId;
        } catch (error) {
          createError.current = error instanceof Error ? error.message : `We could not start ${name} checkout.`;
          throw error;
        }
      }}
      onApprove={async (data, actions) => {
        const order = pending.current;
        if (!order || order.paypalOrderId !== data.orderID) {
          latest.current.onError("We could not match this payment to your order. Check your orders before paying again.");
          return;
        }
        const result = await postJson("/api/paypal/capture-order", order).catch(() => null);
        if (!result) {
          latest.current.onError(`We could not confirm your ${name} payment. Check your orders before trying again.`);
          return;
        }
        if (result.body.code === "INSTRUMENT_DECLINED") {
          // Let the buyer choose another funding source in the same PayPal window.
          await actions.restart();
          return;
        }
        pending.current = null;
        if (result.ok && result.body.status === "PAID") latest.current.onPaid(order.orderId);
        else if (result.status === 202) latest.current.onPending(order.orderId);
        else latest.current.onError(typeof result.body.error === "string" ? result.body.error : `${name} payment could not be confirmed.`);
      }}
      onCancel={() => {
        void release();
        latest.current.onCancelled();
      }}
      onError={() => {
        void release();
        latest.current.onError(createError.current ?? `${name} could not process the payment. Please try again or choose another method.`);
      }}
    >
      {/* Rendered by the SDK wrapper when this funding source is not eligible for the buyer. */}
      <p className="notice" role="status">
        {props.funding === "VENMO"
          ? t("Venmo isn’t available in this browser or device. Venmo works for US buyers in supported mobile and desktop browsers. Choose PayPal or card instead.")
          : props.funding === "PAYLATER"
            ? t("Pay Later isn’t available for this order or account. Choose PayPal or card instead.")
            : t("PayPal isn’t available in this browser. Choose another payment method.")}
      </p>
    </PayPalButtons>
  </div>;
}
