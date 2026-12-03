import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, requireAdminApi } from "@/lib/social-admin-api";
import { autoPostStrategies, loadAutoPostSettings, saveAutoPostSettings } from "@/lib/social-auto-post";

const settingsSchema = z.object({
  enabled: z.boolean(),
  strategy: z.enum(autoPostStrategies),
  delayMinutes: z.number().int().min(0).max(24 * 60),
  reviewBeforePosting: z.boolean(),
  generateCaption: z.boolean(),
  bestSellingMinUnits: z.number().int().min(1).max(1000).default(3),
  newVendorDays: z.number().int().min(1).max(365).default(30)
}).strict();

export async function GET() {
  const { response } = await requireAdminApi();
  if (response) return response;
  return NextResponse.json({ settings: await loadAutoPostSettings(prisma) });
}

export async function PUT(request: Request) {
  const { session, response } = await guardAdminMutation(request, "admin-social-auto-post-settings", 30);
  if (response) return response;
  const parsed = settingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the Auto Post settings and try again." }, { status: 400 });
  const settings = await saveAutoPostSettings(prisma, parsed.data, session.user.id);
  return NextResponse.json({ settings });
}
