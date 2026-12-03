import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { isAdminRole } from "@/lib/admin-roles";

const schema = z.object({ status: z.enum(["APPROVED", "REJECTED"]) });

export async function PATCH(request: Request, { params }: { params: Promise<{ reviewId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-review-moderation", limit: 100, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!isAdminRole(session?.user?.role)) return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose an approval decision." }, { status: 400 });
  const { reviewId } = await params;
  try {
    const updated = await prisma.review.updateMany({ where: { id: reviewId, status: "PENDING" }, data: { status: parsed.data.status } });
    if (!updated.count) return NextResponse.json({ error: "Review not found or already moderated." }, { status: 409 });
    return NextResponse.json({ updated: true });
  } catch (error) {
    console.error("Review moderation failed.", error);
    return NextResponse.json({ error: "Could not moderate review." }, { status: 500 });
  }
}
