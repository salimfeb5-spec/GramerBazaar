import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { marketingSettingsKey, marketingSettingsSchema } from "@/lib/marketing-settings";
import { isAdminRole } from "@/lib/admin-roles";

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-marketing-settings", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = marketingSettingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid marketing settings." }, { status: 400 });
  if (parsed.data.enabled) return NextResponse.json({ error: "Campaign sending is not available yet. Settings can be saved with automation disabled." }, { status: 409 });
  try {
    const value = JSON.stringify(parsed.data);
    await prisma.siteSetting.upsert({
      where: { key: marketingSettingsKey },
      create: { key: marketingSettingsKey, value },
      update: { value }
    });
    return NextResponse.json({ saved: true });
  } catch (error) {
    console.error("Marketing settings update failed.", error);
    return NextResponse.json({ error: "Could not save marketing settings." }, { status: 500 });
  }
}
