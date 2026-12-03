import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { CAMPAIGN_AUDIENCES, CAMPAIGN_CHANNELS, CAMPAIGN_FREQUENCIES, processCampaign } from "@/lib/marketing-campaigns";
import { isAdminRole } from "@/lib/admin-roles";

const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  channel: z.enum(CAMPAIGN_CHANNELS),
  audience: z.enum(CAMPAIGN_AUDIENCES),
  frequency: z.enum(CAMPAIGN_FREQUENCIES),
  subject: z.string().trim().min(2).max(150),
  body: z.string().trim().min(2).max(5000),
  ctaLabel: z.string().trim().max(40).optional(),
  ctaUrl: z.string().trim().max(500).refine((value) => !value || value.startsWith("/") || value.startsWith("https://"), "Use a site path like /categories/fashion or an https:// link.").optional(),
  startAt: z.string().datetime({ offset: true }).optional()
}).strict().refine((value) => value.audience !== "ALL_SUBSCRIBERS" || value.channel === "PUSH", { message: "“All notification subscribers” is for push campaigns only.", path: ["audience"] });

const patchSchema = z.union([
  z.object({ id: z.string().min(5), enabled: z.boolean() }).strict(),
  z.object({ id: z.string().min(5), action: z.literal("run") }).strict()
]);

async function admin() {
  const session = await auth();
  return session?.user?.id && isAdminRole(session.user.role) ? session.user.id : null;
}

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-campaign", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const adminId = await admin();
  if (!adminId) return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid campaign." }, { status: 400 });
  const { startAt, ...data } = parsed.data;
  const campaign = await prisma.marketingCampaign.create({
    data: { ...data, ctaLabel: data.ctaLabel || null, ctaUrl: data.ctaUrl || null, nextRunAt: startAt ? new Date(startAt) : new Date(), createdById: adminId }
  });
  return NextResponse.json({ campaign }, { status: 201 });
}

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-campaign", limit: 120, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  if (!(await admin())) return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const campaign = await prisma.marketingCampaign.findUnique({ where: { id: parsed.data.id } });
  if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
  if ("enabled" in parsed.data) {
    await prisma.marketingCampaign.update({ where: { id: campaign.id }, data: { enabled: parsed.data.enabled, ...(parsed.data.enabled && !campaign.nextRunAt ? { nextRunAt: new Date() } : {}) } });
    return NextResponse.json({ updated: true });
  }
  // Send now: make it due and process batches for up to ~40 seconds; click again to continue.
  if (!campaign.nextRunAt || campaign.nextRunAt > new Date()) {
    await prisma.marketingCampaign.update({ where: { id: campaign.id }, data: { nextRunAt: new Date(), enabled: true } });
  }
  const started = Date.now();
  let done = false;
  while (!done && Date.now() - started < 40_000) done = await processCampaign(campaign.id, 100);
  return NextResponse.json({ done });
}

export async function DELETE(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-campaign", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  if (!(await admin())) return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const parsed = z.object({ id: z.string().min(5) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  await prisma.marketingCampaign.deleteMany({ where: { id: parsed.data.id } });
  return NextResponse.json({ deleted: true });
}

export const maxDuration = 60;
