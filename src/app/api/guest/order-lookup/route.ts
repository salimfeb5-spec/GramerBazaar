import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { guestOrderPath } from "@/lib/guest-checkout";
import { isEmailDeliveryConfigured, sendAccountEmail } from "@/lib/account-email";

const schema = z.object({
  orderNumber: z.string().trim().min(4).max(40),
  email: z.string().trim().toLowerCase().email().max(254)
}).strict();

/**
 * "Track a guest order": emails the order link to the address used at checkout. The response is the
 * same whether or not the order exists, so it cannot be used to discover orders or emails.
 */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "guest-order-lookup", limit: 5, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter your order number and the email used at checkout." }, { status: 400 });
  if (!isEmailDeliveryConfigured()) return NextResponse.json({ error: "Email is temporarily unavailable. Please try again later." }, { status: 503 });
  const baseUrl = process.env.NEXTAUTH_URL;
  try {
    const order = await prisma.order.findFirst({
      where: { orderNumber: parsed.data.orderNumber.toUpperCase(), guestCheckout: true, user: { email: parsed.data.email } },
      select: { id: true, orderNumber: true, user: { select: { email: true } } }
    });
    if (order?.user.email && baseUrl) {
      await sendAccountEmail(
        order.user.email,
        `Your GramerBazaar order ${order.orderNumber}`,
        new URL(guestOrderPath(order.id), baseUrl).toString(),
        `Here is the link to view and track your order ${order.orderNumber}.`
      );
    }
  } catch (error) {
    console.error("Guest order lookup failed.", error);
  }
  return NextResponse.json({ sent: true });
}
