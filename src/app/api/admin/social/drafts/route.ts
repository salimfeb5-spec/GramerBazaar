import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, requireAdminApi } from "@/lib/social-admin-api";
import { createSocialDrafts, listDrafts } from "@/lib/social-drafts";

const schema = z.object({
  templateId: z.string().min(1).max(100),
  accountIds: z.array(z.string().min(1).max(100)).min(1).max(10),
  productId: z.string().min(1).max(100).nullish(),
  campaignId: z.string().min(1).max(100).nullish()
}).strict();

export async function GET() {
  const { response } = await requireAdminApi();
  if (response) return response;
  return NextResponse.json({ drafts: await listDrafts(prisma) });
}

export async function POST(request: Request) {
  const { session, response } = await guardAdminMutation(request, "admin-social-draft");
  if (response) return response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid draft." }, { status: 400 });
  const result = await createSocialDrafts(prisma, { ...parsed.data, accountIds: [...new Set(parsed.data.accountIds)], adminId: session.user.id });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  const created = result.outcomes.filter((outcome) => outcome.postId).length;
  return NextResponse.json({ outcomes: result.outcomes }, { status: created ? 201 : 422 });
}
