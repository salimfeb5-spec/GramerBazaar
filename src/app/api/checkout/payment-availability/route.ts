import { NextResponse } from "next/server";
import { z } from "zod";
import { getCartPayPalAvailability, PAYPAL_UNAVAILABLE_MESSAGE } from "@/lib/vendor-payment-capability";

const querySchema = z.array(z.string().trim().min(1).max(64)).min(1).max(100);

/**
 * GET /api/checkout/payment-availability?productIds=a,b,c
 * PayPal / Venmo / Pay Later are available only when every vendor of these products has a verified
 * PayPal account. Read-only; the checkout API enforces the same rule.
 */
export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("productIds") ?? "";
  const parsed = querySchema.safeParse(raw.split(",").filter(Boolean));
  if (!parsed.success) return NextResponse.json({ error: "Provide productIds." }, { status: 400 });
  try {
    const availability = await getCartPayPalAvailability(parsed.data);
    return NextResponse.json(
      { paypal: availability.available, unsupportedProductIds: availability.unsupportedProductIds, message: availability.available ? null : PAYPAL_UNAVAILABLE_MESSAGE },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Payment availability check failed.", error);
    return NextResponse.json({ paypal: false, unsupportedProductIds: [], message: PAYPAL_UNAVAILABLE_MESSAGE }, { status: 200, headers: { "Cache-Control": "no-store" } });
  }
}
