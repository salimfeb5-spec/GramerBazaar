import { NextResponse } from "next/server";

/**
 * Retired endpoint. PayPal / Venmo are vendor payout accounts and are saved through
 * POST /api/vendor/payment-accounts (Vendor model). Customers have no PayPal / Venmo
 * fields: they pay with Stripe Checkout or cash on delivery.
 * This file (and src/components/CustomerPaymentMethods.tsx) can be deleted.
 */
export async function POST() {
  return NextResponse.json(
    { error: "PayPal and Venmo accounts are only used for seller payouts. Sellers can add them on the Earnings page." },
    { status: 410 }
  );
}
