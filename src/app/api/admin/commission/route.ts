import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { isOwnerRole } from "@/lib/admin-roles";

const rateSchema = z.object({ rate: z.number().min(0).max(50) });

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-commission-update", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  // Payment Settings: Master Admin only.
  if (!session?.user?.id || !isOwnerRole(session.user.role)) return NextResponse.json({ error: "Only the Master Admin can change payment settings." }, { status: 403 });
  const parsed = rateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Set a commission rate from 0% to 50%." }, { status: 400 });
  try {
    const setting = await prisma.siteSetting.upsert({
      where: { key: "marketplace_commission_rate" },
      update: { value: parsed.data.rate.toString() },
      create: { key: "marketplace_commission_rate", value: parsed.data.rate.toString() }
    });
    return NextResponse.json({ rate: Number(setting.value) });
  } catch (error) {
    console.error("Marketplace commission update failed.", error);
    return NextResponse.json({ error: "We could not update the marketplace commission." }, { status: 500 });
  }
}
