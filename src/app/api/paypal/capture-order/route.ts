import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { captureAndSettle } from "@/lib/paypal-checkout";
import { PaymentVerificationError } from "@/lib/order-payment-completion";
import { PayPalApiError } from "@/lib/paypal";
import { notifyAdmins } from "@/lib/return-workflow";
import { verifyGuestOrderToken } from "@/lib/guest-checkout";

const captureSchema = z.object({ orderId: z.string().min(1).max(64), paypalOrderId: z.string().min(1).max(64), guestToken: z.string().min(1).max(100).optional() }).strict();

/**
 * Called by the PayPal JS SDK onApprove handler. The order is marked PAID only when the
 * server-side capture is COMPLETED and matches the order (custom_id, amount, currency).
 */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "paypal-capture", limit: 20, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  const parsed = captureSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid payment confirmation." }, { status: 400 });
  // Signed-in customer: own order. Guest checkout: the signed guest token for this order.
  const owned = session?.user?.id && session.user.role === "CUSTOMER"
    ? await prisma.order.findFirst({ where: { id: parsed.data.orderId, userId: session.user.id }, select: { id: true, orderNumber: true } })
    : verifyGuestOrderToken(parsed.data.orderId, parsed.data.guestToken)
      ? await prisma.order.findFirst({ where: { id: parsed.data.orderId, guestCheckout: true }, select: { id: true, orderNumber: true } })
      : null;
  if (!owned) return NextResponse.json({ error: session?.user?.id ? "Order not found." : "Sign in, or use the guest checkout that created this order." }, { status: session?.user?.id ? 404 : 401 });

  try {
    const result = await captureAndSettle(parsed.data.orderId, parsed.data.paypalOrderId);
    switch (result.state) {
      case "PAID":
        return NextResponse.json({ status: "PAID", orderId: result.orderId, provider: result.provider });
      case "PENDING":
        return NextResponse.json({ status: "PENDING", orderId: result.orderId, message: "PayPal is still confirming your payment. We will update your order automatically." }, { status: 202 });
      case "FAILED":
        if (result.reason === "INSTRUMENT_DECLINED") {
          return NextResponse.json({ status: "DECLINED", code: "INSTRUMENT_DECLINED", error: "Your payment method was declined. Choose another funding source in PayPal or Venmo." }, { status: 402 });
        }
        return NextResponse.json({ status: "FAILED", error: "Your payment was declined. Your items are available again; please try another payment method." }, { status: 402 });
      case "CANCELLED":
        return NextResponse.json({ status: "CANCELLED", error: "This checkout expired before payment. Please place the order again." }, { status: 409 });
    }
  } catch (error) {
    if (error instanceof PaymentVerificationError) {
      console.error("PayPal capture verification failed.", { orderId: parsed.data.orderId, error });
      await notifyAdmins("PayPal payment needs review", `Order ${owned.orderNumber}: ${error.message}`);
      return NextResponse.json({ error: "We could not verify this payment. Our team has been notified; do not pay again." }, { status: 409 });
    }
    console.error("PayPal capture failed.", { orderId: parsed.data.orderId, debugId: error instanceof PayPalApiError ? error.debugId : undefined, error });
    return NextResponse.json({ error: "We could not confirm your payment with PayPal. Check your order status before trying again." }, { status: 502 });
  }
}
