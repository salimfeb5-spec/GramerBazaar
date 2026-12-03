import { NextResponse } from "next/server";
import type { SocialPostStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAdminApi } from "@/lib/social-admin-api";
import { listPostQueue } from "@/lib/social-posts";

const statuses = new Set<string>(["PENDING_APPROVAL", "APPROVED", "SCHEDULED", "PUBLISHING", "PUBLISHED", "FAILED", "UNKNOWN", "REJECTED", "CANCELLED"]);

export async function GET(request: Request) {
  const { response } = await requireAdminApi();
  if (response) return response;
  const requested = new URL(request.url).searchParams.get("status")?.split(",").filter((value) => statuses.has(value)) as SocialPostStatus[] | undefined;
  return NextResponse.json({ posts: await listPostQueue(prisma, requested) });
}
