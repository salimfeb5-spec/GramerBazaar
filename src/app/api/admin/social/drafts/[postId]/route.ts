import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, requireAdminApi } from "@/lib/social-admin-api";
import { getDraftPreview } from "@/lib/social-drafts";
import { checkCaption, type SocialPlatformKey } from "@/lib/social-templates";

type Props = { params: Promise<{ postId: string }> };
const patchSchema = z.object({ caption: z.string().max(6000) }).strict();

export async function GET(_request: Request, { params }: Props) {
  const { response } = await requireAdminApi();
  if (response) return response;
  const preview = await getDraftPreview(prisma, (await params).postId);
  return preview ? NextResponse.json({ draft: preview }) : NextResponse.json({ error: "That draft was not found." }, { status: 404 });
}

export async function PATCH(request: Request, { params }: Props) {
  const { response } = await guardAdminMutation(request, "admin-social-draft");
  if (response) return response;
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "A caption is required." }, { status: 400 });
  const post = await prisma.socialPost.findUnique({ where: { id: (await params).postId }, select: { id: true, status: true, account: { select: { platform: true } } } });
  if (!post) return NextResponse.json({ error: "That draft was not found." }, { status: 404 });
  if (post.status !== "DRAFT") return NextResponse.json({ error: "Only drafts can be edited." }, { status: 409 });
  const problems = checkCaption(parsed.data.caption, post.account.platform as SocialPlatformKey);
  if (problems.length) return NextResponse.json({ error: problems[0], problems }, { status: 400 });
  await prisma.socialPost.update({ where: { id: post.id }, data: { caption: parsed.data.caption } });
  return NextResponse.json({ updated: true });
}

export async function DELETE(request: Request, { params }: Props) {
  const { response } = await guardAdminMutation(request, "admin-social-draft");
  if (response) return response;
  const result = await prisma.socialPost.updateMany({ where: { id: (await params).postId, status: "DRAFT" }, data: { status: "CANCELLED" } });
  return result.count ? NextResponse.json({ cancelled: true }) : NextResponse.json({ error: "Only drafts can be cancelled." }, { status: 409 });
}
