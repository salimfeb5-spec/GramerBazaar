import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, requireAdminApi } from "@/lib/social-admin-api";
import { templateSchema } from "@/lib/social-template-schema";
import { normalizeHashtags, validateTemplateBody } from "@/lib/social-templates";



export async function GET() {
  const { response } = await requireAdminApi();
  if (response) return response;
  const templates = await prisma.socialTemplate.findMany({ orderBy: [{ kind: "asc" }, { name: "asc" }] });
  return NextResponse.json({ templates });
}

export async function POST(request: Request) {
  const { response } = await guardAdminMutation(request, "admin-social-template");
  if (response) return response;
  const parsed = templateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid template." }, { status: 400 });
  const problems = validateTemplateBody(parsed.data.body, parsed.data.kind);
  if (problems.length) return NextResponse.json({ error: problems[0], problems }, { status: 400 });
  const template = await prisma.socialTemplate.create({ data: { ...parsed.data, hashtags: normalizeHashtags(parsed.data.hashtags) } });
  return NextResponse.json({ template }, { status: 201 });
}
