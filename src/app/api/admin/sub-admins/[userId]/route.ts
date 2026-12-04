import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isOwnerRole } from "@/lib/admin-roles";
import { applySubAdminAction, PASSWORD_RULE, subAdminActionSchema } from "@/lib/sub-admins";

// Master Admin only: edit, suspend, reactivate, reset password or delete a Sub-Admin.
export async function PATCH(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const blocked = await protectMutation(request, { key: "sub-admin-update", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isOwnerRole(session.user.role)) return NextResponse.json({ error: "Only the Master Admin can manage Sub-Admins." }, { status: 403 });
  const parsed = subAdminActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const error = field === "password" ? PASSWORD_RULE : field === "email" ? "Enter a valid email address." : field === "storeName" ? "Store name must be 2–60 characters." : field === "name" ? "Name must be 2–80 characters." : "Choose a valid action.";
    return NextResponse.json({ error }, { status: 400 });
  }
  const { userId } = await params;
  try {
    const result = await applySubAdminAction(session.user.id, userId, parsed.data);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ message: result.message });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "That email or store name is already in use." }, { status: 409 });
    console.error("Sub-Admin update failed.", error);
    return NextResponse.json({ error: "We could not update the Sub-Admin." }, { status: 500 });
  }
}
