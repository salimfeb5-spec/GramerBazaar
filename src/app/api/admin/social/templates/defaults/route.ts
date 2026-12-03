import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation } from "@/lib/social-admin-api";
import { defaultTemplates } from "@/lib/social-templates";

// Idempotent: templates are matched by name, so existing (possibly edited) templates are never overwritten.
export async function POST(request: Request) {
  const { response } = await guardAdminMutation(request, "admin-social-template", 10);
  if (response) return response;
  const existing = new Set((await prisma.socialTemplate.findMany({ select: { name: true } })).map((template) => template.name));
  const missing = defaultTemplates.filter((template) => !existing.has(template.name));
  if (missing.length) await prisma.socialTemplate.createMany({ data: missing });
  return NextResponse.json({ created: missing.length });
}
