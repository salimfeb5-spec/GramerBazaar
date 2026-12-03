import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { isAdminRole } from "@/lib/admin-roles";

const updateSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("product"), id: z.string().min(1), featured: z.boolean() }),
  z.object({ type: z.literal("vendor"), id: z.string().min(1), featured: z.boolean() }),
  z.object({ type: z.literal("category"), id: z.string().min(1), featured: z.boolean() })
]);

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-homepage-update", limit: 100, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid homepage feature setting." }, { status: 400 });
  try {
    if (parsed.data.type === "product") {
      await prisma.product.update({ where: { id: parsed.data.id }, data: { isFeatured: parsed.data.featured } });
    } else if (parsed.data.type === "vendor") {
      await prisma.vendor.update({ where: { id: parsed.data.id }, data: { isFeatured: parsed.data.featured } });
    } else {
      await prisma.category.update({ where: { id: parsed.data.id }, data: { isFeatured: parsed.data.featured } });
    }
    return NextResponse.json({ updated: true });
  } catch (error) {
    console.error("Homepage feature update failed.", error);
    return NextResponse.json({ error: "We could not update that homepage item." }, { status: 500 });
  }
}
