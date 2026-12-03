import { prisma } from "@/lib/prisma";

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const vendor = await prisma.vendor.findFirst({
    where: { slug, isApproved: true, user: { isActive: true } },
    select: { user: { select: { imageData: true, imageType: true } } }
  });
  const image = vendor?.user;
  if (!image?.imageData || !image.imageType || !["image/jpeg", "image/png", "image/webp"].includes(image.imageType)) {
    return new Response(null, { status: 404 });
  }
  return new Response(image.imageData, {
    headers: {
      "Content-Type": image.imageType,
      "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
