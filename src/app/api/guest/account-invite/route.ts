import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { sendGuestAccountInvite, verifyGuestOrderToken } from "@/lib/guest-checkout";
import { isEmailDeliveryConfigured } from "@/lib/account-email";

const schema = z.object({ orderId: z.string().min(1).max(64), token: z.string().min(1).max(100) }).strict();

/**
 * Guest → account: email a "create your password" link to the email used for this guest order.
 * The signed order token proves the request comes from the order's link; the email link proves
 * ownership of the address. The password is chosen on the link page.
 */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "guest-account-invite", limit: 5, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !verifyGuestOrderToken(parsed.data.orderId, parsed.data.token)) return NextResponse.json({ error: "This order link is not valid." }, { status: 404 });
  if (!isEmailDeliveryConfigured()) return NextResponse.json({ error: "Email is temporarily unavailable. Please try again later." }, { status: 503 });
  const order = await prisma.order.findFirst({ where: { id: parsed.data.orderId, guestCheckout: true }, select: { userId: true, user: { select: { isGuest: true } } } });
  if (!order) return NextResponse.json({ error: "This order link is not valid." }, { status: 404 });
  if (!order.user.isGuest) return NextResponse.json({ error: "An account already exists for this order. Sign in instead." }, { status: 409 });
  try {
    await sendGuestAccountInvite(order.userId);
    return NextResponse.json({ sent: true });
  } catch (error) {
    console.error("Guest account invite failed.", error);
    return NextResponse.json({ error: "We could not send the email. Please try again." }, { status: 502 });
  }
}
