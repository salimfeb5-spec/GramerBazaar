import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isOwnerRole } from "@/lib/admin-roles";
import { createSubAdmin, createSubAdminSchema, PASSWORD_RULE } from "@/lib/sub-admins";

// Master Admin only: create a Sub-Admin (Name, Email, Password, Store Name). Max 15.
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "sub-admin-create", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isOwnerRole(session.user.role)) return NextResponse.json({ error: "Only the Master Admin can create Sub-Admins." }, { status: 403 });
  const parsed = createSubAdminSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const error = field === "password" ? PASSWORD_RULE : field === "email" ? "Enter a valid email address." : field === "storeName" ? "Store name must be 2–60 characters." : "Name must be 2–80 characters.";
    return NextResponse.json({ error, field }, { status: 400 });
  }
  try {
    const result = await createSubAdmin(session.user.id, parsed.data);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ userId: result.userId }, { status: 201 });
  } catch (error) {
    console.error("Sub-Admin creation failed.", error);
    return NextResponse.json({ error: "We could not create the Sub-Admin." }, { status: 500 });
  }
}
