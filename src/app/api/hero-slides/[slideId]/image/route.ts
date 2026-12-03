import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminRole } from "@/lib/admin-roles";

type HeroImageRouteProps = { params: Promise<{ slideId: string }> };

export async function GET(_request: Request, { params }: HeroImageRouteProps) {
  const { slideId } = await params;
  const slide = await prisma.heroSlide.findUnique({ where: { id: slideId }, select: { image: true, imageData: true, imageType: true, isActive: true } });
  if (!slide) return NextResponse.json({ error: "That slide image is unavailable." }, { status: 404 });
  if (!slide.isActive) {
    const session = await auth();
    if (!isAdminRole(session?.user?.role)) return NextResponse.json({ error: "That slide image is unavailable." }, { status: 404 });
  }
  if (slide.imageData && slide.imageType && ["image/jpeg", "image/png", "image/webp"].includes(slide.imageType)) {
    return new Response(slide.imageData, {
      headers: {
        "Content-Type": slide.imageType,
        "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
  if (slide.image.startsWith("https://images.unsplash.com/")) return NextResponse.redirect(slide.image);
  return NextResponse.json({ error: "That slide image is unavailable." }, { status: 404 });
}
