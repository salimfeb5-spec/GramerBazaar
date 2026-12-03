import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, requireAdminApi } from "@/lib/social-admin-api";

const schema = z.object({
  name: z.string().trim().min(2).max(100),
  type: z.enum(["GENERAL", "PRODUCT", "SALE"]).default("GENERAL"),
  startsAt: z.string().datetime().nullish(),
  endsAt: z.string().datetime().nullish(),
  // Only an existing affiliate link an admin explicitly picks. Campaigns use house links otherwise.
  affiliateLinkId: z.string().min(1).max(100).nullish()
}).strict();

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "campaign";

export async function GET() {
  const { response } = await requireAdminApi();
  if (response) return response;
  const campaigns = await prisma.socialCampaign.findMany({
    orderBy: { createdAt: "desc" }, take: 100,
    select: { id: true, name: true, type: true, status: true, startsAt: true, endsAt: true, utmCampaign: true, affiliateLinkId: true, spend: true, _count: { select: { posts: true } } }
  });
  return NextResponse.json({ campaigns });
}

export async function POST(request: Request) {
  const { session, response } = await guardAdminMutation(request, "admin-social-campaign");
  if (response) return response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid campaign." }, { status: 400 });
  const { startsAt, endsAt, affiliateLinkId, ...rest } = parsed.data;
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) return NextResponse.json({ error: "The end date must be after the start date." }, { status: 400 });
  if (affiliateLinkId && !(await prisma.affiliateLink.findUnique({ where: { id: affiliateLinkId }, select: { id: true } }))) {
    return NextResponse.json({ error: "That affiliate link was not found." }, { status: 404 });
  }
  const campaign = await prisma.socialCampaign.create({
    data: {
      ...rest, createdById: session.user.id, affiliateLinkId: affiliateLinkId ?? null,
      startsAt: startsAt ? new Date(startsAt) : null, endsAt: endsAt ? new Date(endsAt) : null,
      utmCampaign: `${slug(rest.name)}-${randomBytes(3).toString("hex")}`
    },
    select: { id: true, name: true, type: true, status: true, utmCampaign: true }
  });
  return NextResponse.json({ campaign }, { status: 201 });
}
