import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { merchantSettingsKey, merchantSettingsSchema } from "@/lib/google-merchant";
import { loadMerchantSettings, prismaBatchFetcher, prismaMerchantStore, runMerchantRefresh } from "@/lib/google-merchant-feed";
import { prisma } from "@/lib/prisma";
import { siteUrl } from "@/lib/seo";
import { isAdminRole } from "@/lib/admin-roles";

export const maxDuration = 60;

async function isAdmin() {
  const session = await auth();
  return Boolean(session?.user?.id && isAdminRole(session.user.role));
}

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-merchant-settings", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  if (!await isAdmin()) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = merchantSettingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid Merchant Center settings." }, { status: 400 });
  try {
    const known = new Set((await prisma.category.findMany({ select: { id: true } })).map((category) => category.id));
    const categoryMap = Object.fromEntries(Object.entries(parsed.data.categoryMap).filter(([id, value]) => known.has(id) && value));
    const apparelDefaults = Object.fromEntries(Object.entries(parsed.data.apparelDefaults).filter(([id, value]) => known.has(id) && (value.gender || value.ageGroup)));
    const value = JSON.stringify({ ...parsed.data, categoryMap, apparelDefaults });
    await prisma.siteSetting.upsert({ where: { key: merchantSettingsKey }, create: { key: merchantSettingsKey, value }, update: { value } });
    return NextResponse.json({ saved: true });
  } catch (error) {
    console.error("Merchant settings update failed.", error);
    return NextResponse.json({ error: "Could not save Merchant Center settings." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-merchant-refresh", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  if (!await isAdmin()) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = z.object({ action: z.literal("refresh"), restart: z.boolean().optional() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  try {
    const settings = await loadMerchantSettings(prisma);
    const result = await runMerchantRefresh({
      fetchBatch: prismaBatchFetcher(prisma, "all"),
      store: prismaMerchantStore(prisma),
      context: { baseUrl: siteUrl(), settings },
      restart: parsed.data.restart ?? true,
      budgetMs: 45_000
    });
    return NextResponse.json({ status: result.status, processed: result.processed });
  } catch (error) {
    console.error("Merchant refresh failed.", error);
    return NextResponse.json({ error: "Feed refresh failed." }, { status: 500 });
  }
}
