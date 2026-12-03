/**
 * Vendor payout routing. Payment methods are filtered at checkout by vendor capability, so every
 * order is paid out end-to-end on the processor that collected it:
 *
 *   Customer paid by                         Release Payment
 *   Card / Apple Pay / Google Pay (Stripe)   Stripe Connect transfer (Stripe Connect is required)
 *   PayPal / Venmo / Pay Later (PayPal)      PayPal Payouts from the GramerBazaar PayPal balance to the
 *                                            vendor's PayPal email (or Venmo handle if they chose Venmo)
 *
 * PayPal checkout is only offered when every vendor in the cart has a verified PayPal account
 * (vendor-payment-capability.ts). If a vendor removed their PayPal account after the order was
 * paid, the payout falls back to Stripe Connect (funded from the Stripe balance) so it is never stuck.
 *
 *   payoutMethod        where the vendor is paid       STRIPE | PAYPAL | VENMO
 *   payoutProvider      the rail that moves the money  STRIPE_CONNECT | PAYPAL_PAYOUTS | MANUAL
 *   payoutDestination   Stripe account id, PayPal email or @Venmo handle
 *   payoutTransactionId Stripe transfer id / PayPal payout transaction id / manual reference
 */
import type { PaymentProvider, PayoutProvider, VendorPayoutMethod } from "@prisma/client";

export type PayoutAccounts = {
  stripeAccountId: string | null;
  paypalEmail: string | null;
  venmoUsername: string | null;
  payoutMethod?: VendorPayoutMethod | null;
};

/** How the customer paid the order (both fields come from Order). */
export type OrderFunding = {
  paymentProvider: PaymentProvider | null;
  paymentMethod: string | null;
};

export type PayoutRoute = {
  payoutMethod: VendorPayoutMethod;
  payoutProvider: PayoutProvider;
  payoutDestination: string | null;
};

export const VENDOR_PAYOUT_METHODS = ["STRIPE", "PAYPAL", "VENMO"] as const satisfies readonly VendorPayoutMethod[];

export const payoutMethodLabels: Record<VendorPayoutMethod, string> = {
  STRIPE: "Stripe Connect",
  PAYPAL: "PayPal",
  VENMO: "Venmo"
};

export const payoutProviderLabels: Record<PayoutProvider, string> = {
  STRIPE_CONNECT: "Stripe Connect",
  MANUAL: "Recorded manually",
  PAYPAL_PAYOUTS: "PayPal Payouts"
};

/** The account a payout with this method goes to, or null when the vendor has not set it up. */
export function payoutDestinationFor(method: VendorPayoutMethod, vendor: PayoutAccounts) {
  switch (method) {
    case "STRIPE": return vendor.stripeAccountId;
    case "PAYPAL": return vendor.paypalEmail;
    case "VENMO": return vendor.venmoUsername ? `@${vendor.venmoUsername}` : null;
  }
}

/** Wallet for PayPal payouts: Venmo if the vendor chose it, else PayPal email, else Venmo; null if none. */
export function vendorPayPalWallet(vendor: PayoutAccounts): "PAYPAL" | "VENMO" | null {
  if (vendor.payoutMethod === "VENMO" && vendor.venmoUsername) return "VENMO";
  if (vendor.paypalEmail) return "PAYPAL";
  if (vendor.venmoUsername) return "VENMO";
  return null;
}

/** Where PayPal payouts go for the settings screen: VENMO when chosen, otherwise PAYPAL. */
export function resolveVendorPayoutMethod(vendor: PayoutAccounts): VendorPayoutMethod {
  return vendor.payoutMethod === "VENMO" ? "VENMO" : vendor.payoutMethod === "PAYPAL" ? "PAYPAL" : "STRIPE";
}

/** Paid through PayPal (PayPal, Venmo or PayPal Pay Later): the money is in the GramerBazaar PayPal balance. */
export function isPayPalFundedPayment(funding: OrderFunding) {
  return funding.paymentProvider === "PAYPAL" || funding.paymentProvider === "VENMO";
}

/** Where a payout for this order goes, per the routing table above. */
export function resolvePayoutRoute(vendor: PayoutAccounts, funding: OrderFunding): PayoutRoute {
  const wallet = isPayPalFundedPayment(funding) ? vendorPayPalWallet(vendor) : null;
  if (wallet) {
    return { payoutMethod: wallet, payoutProvider: "PAYPAL_PAYOUTS", payoutDestination: payoutDestinationFor(wallet, vendor) };
  }
  return { payoutMethod: "STRIPE", payoutProvider: "STRIPE_CONNECT", payoutDestination: vendor.stripeAccountId };
}
