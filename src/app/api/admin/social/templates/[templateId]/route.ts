import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation } from "@/lib/social-admin-api";
import { normalizeHashtags, validateTemplateBody } from "@/lib/social-templates";
import { templateSchema } from "@/lib/social-template-schema";

type Props = { params: Promise<{ templateId: string }> };

export async function PATCH(request: Request, { params }: Props) {
  const { response } = await guardAdminMutation(request, "admin-social-template");
  if (response) return response;
  const { templateId } = await params;
  const parsed = templateSchema.partial().safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid template." }, { status: 400 });
  const existing = await prisma.socialTemplate.findUnique({ where: { id: templateId } });
  if (!existing) return NextResponse.json({ error: "That template was not found." }, { status: 404 });
  const next = { ...existing, ...parsed.data, hashtags: parsed.data.hashtags ? normalizeHashtags(parsed.data.hashtags) : existing.hashtags };
  const problems = validateTemplateBody(next.body, next.kind);
  if (problems.length) return NextResponse.json({ error: problems[0], problems }, { status: 400 });
  const contentChanged = next.body !== existing.body || next.kind !== existing.kind || next.hashtags.join() !== existing.hashtags.join();
  const template = await prisma.socialTemplate.update({
    where: { id: templateId },
    data: {
      name: next.name, kind: next.kind, platform: next.platform, body: next.body, hashtags: next.hashtags, isActive: next.isActive,
      ...(contentChanged ? { version: { increment: 1 } } : {})
    }
  });
  return NextResponse.json({ template });
}

// Templates referenced by drafts are deactivated rather than deleted so history stays intact.
export async function DELETE(request: Request, { params }: Props) {
  const { response } = await guardAdminMutation(request, "admin-social-template");
  if (response) return response;
  const { templateId } = await params;
  const existing = await prisma.socialTemplate.findUnique({ where: { id: templateId }, select: { id: true, _count: { select: { posts: true } } } });
  if (!existing) return NextResponse.json({ error: "That template was not found." }, { status: 404 });
  if (existing._count.posts) {
    await prisma.socialTemplate.update({ where: { id: templateId }, data: { isActive: false } });
    return NextResponse.json({ deactivated: true });
  }
  await prisma.socialTemplate.delete({ where: { id: templateId } });
  return NextResponse.json({ deleted: true });
}
