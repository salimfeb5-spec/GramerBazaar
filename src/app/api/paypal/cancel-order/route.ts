import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { cancelPayPalCheckout } from "@/lib/paypal-checkout";
import { PaymentVerificationError } from "@/lib/order-payment-completion";
import { verifyGuestOrderToken } from "@/lib/guest-checkout";

const cancelSchema = z.object({ orderId: z.string().min(1).max(64), paypalOrderId: z.string().min(1).max(64), guestToken: z.string().min(1).max(100).optional() }).strict();

/**
 * Called when the buyer closes or cancels the PayPal/Venmo window. The order is released only after
 * PayPal confirms it was not approved or paid; an approved order is captured instead.
 */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "paypal-cancel", limit: 20, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  const parsed = cancelSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  // Signed-in customer: own order. Guest checkout: the signed guest token for this order.
  const owned = session?.user?.id && session.user.role === "CUSTOMER"
    ? await prisma.order.findFirst({ where: { id: parsed.data.orderId, userId: session.user.id }, select: { id: true } })
    : verifyGuestOrderToken(parsed.data.orderId, parsed.data.guestToken)
      ? await prisma.order.findFirst({ where: { id: parsed.data.orderId, guestCheckout: true }, select: { id: true } })
      : null;
  if (!owned) return NextResponse.json({ error: "Order not found." }, { status: 404 });
  try {
    const result = await cancelPayPalCheckout(parsed.data.orderId, parsed.data.paypalOrderId);
    return NextResponse.json({ status: result.state, orderId: result.orderId });
  } catch (error) {
    if (error instanceof PaymentVerificationError) return NextResponse.json({ error: "This payment does not match the order." }, { status: 409 });
    console.error("PayPal checkout cancellation failed.", { orderId: parsed.data.orderId, error });
    // The cron reconciliation releases the order if it is never paid.
    return NextResponse.json({ error: "We could not release this checkout right now. It will be released automatically if unpaid." }, { status: 502 });
  }
}
