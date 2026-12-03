import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation } from "@/lib/social-admin-api";
import { socialSettingsKey, socialSettingsSchema } from "@/lib/social-settings";

export async function PATCH(request: Request) {
  const { response } = await guardAdminMutation(request, "admin-social-settings");
  if (response) return response;
  const parsed = socialSettingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid social settings." }, { status: 400 });
  if (parsed.data.enabled) {
    const active = await prisma.socialAccount.count({ where: { isEnabled: true, status: "ACTIVE", connection: { status: "ACTIVE" } } });
    if (!active) return NextResponse.json({ error: "Enable at least one healthy social account before turning social publishing on." }, { status: 409 });
  }
  const value = JSON.stringify(parsed.data);
  await prisma.siteSetting.upsert({ where: { key: socialSettingsKey }, create: { key: socialSettingsKey, value }, update: { value } });
  return NextResponse.json({ saved: true });
}
