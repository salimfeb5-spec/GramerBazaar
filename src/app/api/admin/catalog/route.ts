import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isAdminRole, isOwnerRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { applyCatalogAction, catalogActionAllowed, CatalogPermissionError, updateCatalogProduct } from "@/lib/admin-catalog";
import { removeFromFeaturedSlots } from "@/lib/home-settings";

const ids = z.array(z.string().min(1).max(60)).min(1).max(200).refine((list) => new Set(list).size === list.length, "Selected products must be unique.");
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["unpublish", "delete", "restore", "purge"]), productIds: ids }).strict(),
  z.object({
    action: z.literal("edit"),
    productId: z.string().min(1).max(60),
    name: z.string().trim().min(3).max(120).optional(),
    stock: z.number().int().min(0).max(100000).nullable().optional(),
    sellingPrice: z.number().positive().max(10_000_000),
    discountPrice: z.number().positive().max(10_000_000).nullable()
  }).strict()
]);

/** Admin → Products: unpublish / delete (Trash) / restore / permanent delete / edit price. */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-catalog", limit: 300, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the request." }, { status: 400 });
  const isOwner = isOwnerRole(session.user.role);
  if (parsed.data.action !== "edit" && !catalogActionAllowed(parsed.data.action, isOwner)) {
    return NextResponse.json({ error: new CatalogPermissionError().message }, { status: 403 });
  }
  const admin = await prisma.user.findUnique({ where: { id: session.user.id }, select: { name: true, email: true } });
  const actor = { id: session.user.id, name: admin?.name ?? admin?.email ?? "Admin", isOwner };
  try {
    if (parsed.data.action === "edit") {
      const { productId, name, stock, sellingPrice, discountPrice } = parsed.data;
      const fields = await updateCatalogProduct(prisma, productId, { name, stock, sellingPrice, discountPrice }, actor);
      return NextResponse.json({ saved: true, price: fields.price, compareAt: fields.compareAt });
    }
    const result = await applyCatalogAction(prisma, parsed.data.action, parsed.data.productIds, actor);
    if (parsed.data.action !== "restore") await removeFromFeaturedSlots(parsed.data.productIds);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof CatalogPermissionError) return NextResponse.json({ error: error.message }, { status: 403 });
    const message = error instanceof Error ? error.message : "Unexpected error.";
    if (/^(Enter|The discount|That product)/.test(message)) return NextResponse.json({ error: message }, { status: 400 });
    console.error("Admin catalog action failed.", error);
    return NextResponse.json({ error: "We could not update the selected products." }, { status: 500 });
  }
}
