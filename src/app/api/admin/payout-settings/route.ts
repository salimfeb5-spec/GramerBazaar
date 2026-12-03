import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { savePayoutSettings } from "@/lib/payout-management";
import { isOwnerRole } from "@/lib/admin-roles";

const schema = z.object({
  commissionRate: z.number().min(0).max(50),
  autoRelease: z.boolean(),
  holdDays: z.number().int().min(0).max(90),
  minimumAmount: z.number().min(0).max(100000)
}).strict();

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-payout-settings", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isOwnerRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the payout settings." }, { status: 400 });
  try {
    const settings = await savePayoutSettings(parsed.data, session.user.id);
    return NextResponse.json({ settings });
  } catch (error) {
    console.error("Payout settings update failed.", error);
    return NextResponse.json({ error: "We could not save the payout settings." }, { status: 500 });
  }
}
