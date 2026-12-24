import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";
import { isOwnerRole } from "@/lib/admin-roles";
import { storeDetailsSchema, updateStoreDetails } from "@/lib/admin-stores";

/** Admin → Stores → Manage store: edit name, description and address (Master Admin only, audit-logged). */
export async function PATCH(request: Request, { params }: { params: Promise<{ vendorId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-store-edit", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isOwnerRole(session.user.role)) return NextResponse.json({ error: "Only the Master Admin can edit store details." }, { status: 403 });
  const { vendorId } = await params;
  const parsed = storeDetailsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the store details." }, { status: 400 });
  const result = await updateStoreDetails(prisma, vendorId, parsed.data, { id: session.user.id });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === "Store not found." ? 404 : 409 });
  return NextResponse.json({ ok: true, changed: result.changed });
}
