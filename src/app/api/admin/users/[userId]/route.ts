import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { isAdminRole, isOwnerRole } from "@/lib/admin-roles";

const updateSchema = z.object({
  role: z.enum(["CUSTOMER", "VENDOR", "ADMIN"]).optional(),
  isActive: z.boolean().optional(),
  /** Approve an email/password account that could not verify by email: marks the email verified. */
  approve: z.literal(true).optional()
}).refine((value) => Object.keys(value).length > 0);

export async function PATCH(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-user-update", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid role, account status or approval." }, { status: 400 });
  const { userId } = await params;
  if (userId === session.user.id && parsed.data.isActive === false) {
    return NextResponse.json({ error: "You cannot deactivate your own administrator account." }, { status: 400 });
  }
  try {
    const existing = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, deletedAt: true } });
    if (!existing) return NextResponse.json({ error: "Account not found." }, { status: 404 });
    // Sub-Admins cannot change Master Admin or Sub-Admin accounts, or grant admin access.
    if ((isAdminRole(existing.role) || parsed.data.role === "ADMIN") && !isOwnerRole(session.user.role)) {
      return NextResponse.json({ error: "Only the Master Admin can change admin accounts." }, { status: 403 });
    }
    if (existing.deletedAt && parsed.data.isActive === true) return NextResponse.json({ error: "This account is deleted. Restore it from Database Management first." }, { status: 409 });
    if (existing.role === "AFFILIATE" && parsed.data.role !== undefined) {
      return NextResponse.json({ error: "Affiliate accounts hold earnings and payout records and cannot change role." }, { status: 400 });
    }
    const { approve, ...changes } = parsed.data;
    const user = await prisma.user.update({
      where: { id: userId },
      data: { ...changes, ...(approve ? { emailVerified: new Date() } : {}) },
      select: { id: true, role: true, isActive: true }
    });
    return NextResponse.json({ user });
  } catch (error) {
    console.error("Admin user update failed.", error);
    return NextResponse.json({ error: "We could not update that account." }, { status: 500 });
  }
}
