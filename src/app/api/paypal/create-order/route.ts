import { NextResponse } from "next/server";
import { POST as checkout } from "@/app/api/checkout/route";
import { isPayPalMethod } from "@/lib/payment-methods";

/**
 * Create a PayPal order for the PayPal JS SDK `createOrder` callback (PayPal, Venmo or Pay Later).
 *
 * Runs the full marketplace checkout (same as Stripe): validates the bag and stock, quotes shipping,
 * reserves stock, computes commission / vendor earnings / affiliate / shipping allocations, and
 * creates a PENDING order. It then creates the PayPal order server-side (amount from the database,
 * custom_id = our order id) and returns its id. Nothing is marked paid here.
 *
 * Body: the checkout payload (items, delivery address, ...) with paymentMethod PAYPAL | VENMO | PAYLATER.
 * Response 201: { orderId, orderNumber, paypalOrderId }
 */
export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const method = typeof body === "object" && body !== null && "paymentMethod" in body ? body.paymentMethod : undefined;
  if (typeof method !== "string" || !isPayPalMethod(method)) {
    return NextResponse.json({ error: "Choose PayPal, Venmo or Pay Later." }, { status: 400 });
  }
  // Same origin, auth and rate-limit checks as /api/checkout (headers are passed through).
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  return checkout(new Request(request.url, { method: "POST", headers, body: JSON.stringify(body) }));
}
