import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { deleteReviewMedia } from "@/lib/review-media";
import { isAdminRole } from "@/lib/admin-roles";

export async function DELETE(request: Request, { params }: { params: Promise<{ mediaId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-review-media", limit: 100, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!isAdminRole(session?.user?.role)) return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  const { mediaId } = await params;
  try {
    const media = await prisma.reviewMedia.findUnique({ where: { id: mediaId } });
    if (!media) return NextResponse.json({ error: "Media not found." }, { status: 404 });
    await deleteReviewMedia(media);
    await prisma.reviewMedia.deleteMany({ where: { id: mediaId } });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error("Review media deletion failed.", error);
    return NextResponse.json({ error: "Could not delete review media." }, { status: 500 });
  }
}
