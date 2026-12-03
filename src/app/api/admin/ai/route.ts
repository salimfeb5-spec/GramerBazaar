import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { getAIProviderConfiguration } from "@/lib/ai-provider";
import { prisma } from "@/lib/prisma";
import { isAdminRole } from "@/lib/admin-roles";

const providerSchema = z.object({ provider: z.enum(["openai", "azure-openai"]) });

async function isAdmin() {
  const session = await auth();
  return Boolean(session?.user?.id && isAdminRole(session.user.role));
}

export async function GET() {
  if (!await isAdmin()) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  try {
    return NextResponse.json(await getAIProviderConfiguration());
  } catch (error) {
    console.error("Could not load AI provider settings.", error);
    return NextResponse.json({ error: "AI settings are temporarily unavailable." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-ai-settings", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  if (!await isAdmin()) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = providerSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose OpenAI or Azure OpenAI." }, { status: 400 });
  try {
    await prisma.siteSetting.upsert({
      where: { key: "ai_provider" },
      update: { value: parsed.data.provider },
      create: { key: "ai_provider", value: parsed.data.provider }
    });
    return NextResponse.json(await getAIProviderConfiguration());
  } catch (error) {
    console.error("AI provider setting update failed.", error);
    return NextResponse.json({ error: "We could not save the AI provider setting." }, { status: 500 });
  }
}
