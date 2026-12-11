import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isAdminRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { COUPON_CODE_MAX, COUPON_SLOT_COUNT, CouponError, saveCouponSlot } from "@/lib/coupons";

const schema = z.object({
  slot: z.number().int().min(1).max(COUPON_SLOT_COUNT),
  code: z.string().max(COUPON_CODE_MAX + 20),
  percent: z.number().min(0).max(100).nullable()
}).strict();

/** Admin → Coupon: save (or clear) one of the 5 coupon slots. Admin and Sub-Admin. */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-coupons", limit: 120, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a coupon code and a discount between 0 and 100%." }, { status: 400 });
  try {
    const saved = await saveCouponSlot(prisma, parsed.data, session.user.id);
    return NextResponse.json({ saved });
  } catch (error) {
    if (error instanceof CouponError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("Coupon save failed.", error);
    return NextResponse.json({ error: "We could not save the coupon. Please try again." }, { status: 500 });
  }
}
