import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { findCoupon, INVALID_COUPON_MESSAGE } from "@/lib/coupons";

const schema = z.object({ code: z.string().max(80) }).strict();

/** Checkout "Apply Coupon": returns the coupon's percent. The order total is recalculated on the server at checkout. */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "checkout-coupon", limit: 30, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !parsed.data.code.trim()) return NextResponse.json({ error: "Enter a coupon code." }, { status: 400 });
  const coupon = await findCoupon(prisma, parsed.data.code);
  if (!coupon) return NextResponse.json({ error: INVALID_COUPON_MESSAGE }, { status: 404 });
  return NextResponse.json({ coupon });
}
