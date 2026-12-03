import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation } from "@/lib/social-admin-api";

const schema = z.object({ spend: z.number().min(0).max(10_000_000) }).strict();

export async function PATCH(request: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const { response } = await guardAdminMutation(request, "admin-social-campaign-spend");
  if (response) return response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a spend amount of zero or more." }, { status: 400 });
  const { campaignId } = await params;
  const updated = await prisma.socialCampaign.updateMany({ where: { id: campaignId }, data: { spend: Math.round(parsed.data.spend * 100) / 100 } });
  if (updated.count === 0) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
