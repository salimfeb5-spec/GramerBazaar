import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isAdminRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { createCategory, createSubcategory, deleteSubcategory, SubcategoryError, updateCategory, updateSubcategory } from "@/lib/subcategories";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), categoryId: z.string().min(1).max(60), name: z.string().max(80), nameBn: z.string().max(80).nullable().optional() }).strict(),
  z.object({ action: z.literal("update"), id: z.string().min(1).max(80), name: z.string().max(80).optional(), nameBn: z.string().max(80).nullable().optional(), isActive: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("delete"), id: z.string().min(1).max(80) }).strict(),
  z.object({ action: z.literal("createCategory"), name: z.string().max(80), nameBn: z.string().max(80).nullable().optional() }).strict(),
  z.object({ action: z.literal("updateCategory"), id: z.string().min(1).max(80), name: z.string().max(80).optional(), nameBn: z.string().max(80).nullable().optional() }).strict()
]);

/** Admin → Categories: create/rename main categories; add, rename, enable/disable and safely delete subcategories (Admin and Sub-Admin). */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-subcategories", limit: 300, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the subcategory details and try again." }, { status: 400 });
  try {
    const input = parsed.data;
    if (input.action === "create") return NextResponse.json({ subcategory: await createSubcategory(prisma, input) });
    if (input.action === "createCategory") return NextResponse.json({ category: await createCategory(prisma, input) });
    if (input.action === "updateCategory") return NextResponse.json({ category: await updateCategory(prisma, input.id, input) });
    if (input.action === "update") return NextResponse.json({ subcategory: await updateSubcategory(prisma, input.id, input) });
    await deleteSubcategory(prisma, input.id);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    if (error instanceof SubcategoryError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("Subcategory change failed.", error);
    return NextResponse.json({ error: "We could not save the subcategory. Please try again." }, { status: 500 });
  }
}
