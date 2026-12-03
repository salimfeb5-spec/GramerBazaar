import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation } from "@/lib/social-admin-api";
import { evaluateSocialProduct } from "@/lib/social-drafts";
import { templateValues } from "@/lib/social-content";
import { siteUrl } from "@/lib/seo";
import { renderTemplate } from "@/lib/social-templates";

const schema = z.object({
  body: z.string().max(1800),
  kind: z.enum(["POST", "PRODUCT", "SALE"]),
  hashtags: z.array(z.string().max(60)).max(40).default([]),
  platform: z.enum(["FACEBOOK_PAGE", "INSTAGRAM"]),
  productId: z.string().min(1).max(100).optional()
}).strict();

export async function POST(request: Request) {
  const { response } = await guardAdminMutation(request, "admin-social-preview", 120);
  if (response) return response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid preview request." }, { status: 400 });
  const { productId, platform, ...template } = parsed.data;
  const link = siteUrl();
  if (!productId) {
    if (template.kind !== "POST") return NextResponse.json({ error: "Pick a product to preview this template." }, { status: 400 });
    return NextResponse.json(renderTemplate(template, { link }, platform));
  }
  const evaluated = await evaluateSocialProduct(prisma, productId);
  if (!evaluated) return NextResponse.json({ error: "That product was not found." }, { status: 404 });
  if (!evaluated.eligible) return NextResponse.json({ error: `This product cannot be promoted: ${evaluated.reasons[0]}` }, { status: 409 });
  return NextResponse.json(renderTemplate(template, templateValues(evaluated.content), platform));
}
