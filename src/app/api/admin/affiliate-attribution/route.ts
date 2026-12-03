import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { isAdminRole } from "@/lib/admin-roles";

const schema = z.object({ windowDays: z.number().int().min(1).max(90) });

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-affiliate-attribution", limit: 20, windowMs: 3600000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Set a whole number of days from 1 to 90." }, { status: 400 });
  try {
    await prisma.siteSetting.upsert({
      where: { key: "affiliate_attribution_window_days" },
      update: { value: String(parsed.data.windowDays) },
      create: { key: "affiliate_attribution_window_days", value: String(parsed.data.windowDays) }
    });
    return NextResponse.json({ windowDays: parsed.data.windowDays });
  } catch (error) {
    console.error("Could not save affiliate attribution window.", error);
    return NextResponse.json({ error: "Could not save affiliate attribution settings." }, { status: 500 });
  }
}
