import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isCloudinaryDeliveryUrl } from "@/lib/cloudinary-urls";
import { isAdminRole } from "@/lib/admin-roles";

type MediaRouteProps = { params: Promise<{ productId: string; mediaId: string }> };

export async function GET(_request: Request, { params }: MediaRouteProps) {
  const { productId, mediaId } = await params;
  const select = {
    productId: true,
    type: true,
    contentType: true,
    data: true,
    url: true,
    fileName: true,
    product: { select: { isActive: true, isApproved: true, vendor: { select: { userId: true } } } }
  } as const;
  // Listings reference images by position (e.g. /media/0) because they do not load media ids.
  const media = /^\d+$/.test(mediaId)
    ? (await prisma.productMedia.findMany({ where: { productId, type: "IMAGE" }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], skip: Number(mediaId), take: 1, select }))[0] ?? null
    : await prisma.productMedia.findUnique({ where: { id: mediaId }, select });
  if (!media || media.productId !== productId) {
    return NextResponse.json({ error: "That product media is unavailable." }, { status: 404 });
  }
  const publiclyVisible = media.product.isActive && media.product.isApproved;
  if (!publiclyVisible) {
    const session = await auth();
    if (!isAdminRole(session?.user?.role) && session?.user?.id !== media.product.vendor?.userId) {
      return NextResponse.json({ error: "That product media is unavailable." }, { status: 404 });
    }
  }
  if (!["image/jpeg", "image/png", "image/webp", "video/mp4"].includes(media.contentType)) {
    return NextResponse.json({ error: "That product media is unavailable." }, { status: 404 });
  }
  if (media.url) {
    if (!isCloudinaryDeliveryUrl(media.url)) {
      return NextResponse.json({ error: "That product media is unavailable." }, { status: 404 });
    }
    const remoteUrl = new URL(media.url);
    return new Response(null, {
      status: 302,
      headers: {
        Location: remoteUrl.toString(),
        "Cache-Control": publiclyVisible ? "public, max-age=60, stale-while-revalidate=300" : "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
  if (!media.data) return NextResponse.json({ error: "That product media is unavailable." }, { status: 404 });
  return new Response(media.data, {
    headers: {
      "Content-Type": media.contentType,
      "Cache-Control": publiclyVisible ? "public, max-age=60, stale-while-revalidate=300" : "private, no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
