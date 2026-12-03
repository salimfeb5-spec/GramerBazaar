import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdminApi } from "@/lib/social-admin-api";
import { socialPerformanceReport, type SocialPlatformName, type SocialSegment } from "@/lib/social-report";

const platforms = ["FACEBOOK_PAGE", "INSTAGRAM"];
const segments = ["HOUSE", "AFFILIATE"];

export async function GET(request: Request) {
  const { response } = await requireAdminApi();
  if (response) return response;
  const params = new URL(request.url).searchParams;
  const to = params.get("to") ? new Date(params.get("to")!) : new Date();
  const from = params.get("from") ? new Date(params.get("from")!) : new Date(to.getTime() - 30 * 86400000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to || to.getTime() - from.getTime() > 366 * 86400000) {
    return NextResponse.json({ error: "Choose a valid date range of up to one year." }, { status: 400 });
  }
  const platform = params.get("platform");
  const segment = params.get("segment");
  if ((platform && !platforms.includes(platform)) || (segment && !segments.includes(segment))) return NextResponse.json({ error: "Invalid filter." }, { status: 400 });
  return NextResponse.json(await socialPerformanceReport(prisma, { from, to }, {
    campaignId: params.get("campaignId") || undefined, platform: (platform as SocialPlatformName | null) ?? undefined, segment: (segment as SocialSegment | null) ?? undefined
  }));
}
