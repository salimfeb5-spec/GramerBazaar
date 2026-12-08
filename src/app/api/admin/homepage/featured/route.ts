import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isAdminRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { FEATURED_SLOT_COUNT, saveFeaturedSlot } from "@/lib/home-settings";

async function requireAdminSession() {
  const session = await auth();
  return session?.user?.id && isAdminRole(session.user.role) ? session : null;
}

const liveWhere = { isApproved: true, isActive: true, status: "ACTIVE" as const, stock: { gt: 0 }, deletedAt: null };

/** GET ?q= : live products for a featured slot's search box (max 25). */
export async function GET(request: Request) {
  if (!(await requireAdminSession())) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const q = new URL(request.url).searchParams.get("q")?.trim().slice(0, 100) ?? "";
  const products = await prisma.product.findMany({
    where: { ...liveWhere, ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { sku: { contains: q, mode: "insensitive" } }, { vendor: { name: { contains: q, mode: "insensitive" } } }] } : {}) },
    select: { id: true, name: true, price: true, image: true, vendor: { select: { name: true } } },
    orderBy: { updatedAt: "desc" },
    take: 25
  });
  return NextResponse.json({ products: products.map((product) => ({ id: product.id, name: product.name, price: Number(product.price), image: product.image, store: product.vendor?.name ?? null })) });
}

const schema = z.object({ slot: z.number().int().min(1).max(FEATURED_SLOT_COUNT), productId: z.string().min(1).max(60).nullable() }).strict();

/** PUT { slot: 1–8, productId | null } : saves one Featured slot (null clears it). */
export async function PUT(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-home-featured", limit: 200, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  if (!(await requireAdminSession())) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a slot and a product." }, { status: 400 });
  if (parsed.data.productId) {
    const product = await prisma.product.findFirst({ where: { id: parsed.data.productId, ...liveWhere }, select: { id: true } });
    if (!product) return NextResponse.json({ error: "That product is not live on the storefront, so it cannot be featured." }, { status: 400 });
  }
  const slots = await saveFeaturedSlot(parsed.data.slot - 1, parsed.data.productId);
  return NextResponse.json({ saved: true, slots });
}
