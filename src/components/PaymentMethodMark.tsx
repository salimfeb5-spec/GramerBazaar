"use client";

import { CreditCard } from "lucide-react";
import { PayPalFundingMark } from "@/components/payments/PayPalCheckout";
import { useI18n } from "@/components/I18nProvider";

/**
 * Payment logo for a checkout option. PayPal, Venmo and Pay Later use the official marks from the
 * PayPal SDK, so this must render inside <PayPalProvider> for those methods.
 */
export function PaymentMethodMark({ method }: { method: "STRIPE" | "PAYPAL" | "VENMO" | "PAYLATER" | "CASH_ON_DELIVERY" }) {
  const { t } = useI18n();
  if (method === "STRIPE") {
    return <span className="payment-mark payment-mark-card" aria-hidden="true">
      <CreditCard size={22} />
      <span className="payment-card-brands">{t("Visa · Mastercard · Amex · Apple Pay · Google Pay")}</span>
    </span>;
  }
  if (method === "CASH_ON_DELIVERY") return <span className="payment-mark" aria-hidden="true">{t("Cash")}</span>;
  return <PayPalFundingMark funding={method} />;
}
