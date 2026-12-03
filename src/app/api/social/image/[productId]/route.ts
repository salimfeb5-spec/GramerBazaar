import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { prepareSocialImage } from "@/lib/social-image";

type Props = { params: Promise<{ productId: string }> };

// Public JPEG that Meta fetches when publishing. Only approved, active products are served.
export async function GET(_request: Request, { params }: Props) {
  const { productId } = await params;
  const media = await prisma.productMedia.findFirst({
    where: { productId, type: "IMAGE", contentType: { in: ["image/jpeg", "image/png", "image/webp"] }, product: { isActive: true, isApproved: true, approvalStatus: "APPROVED", status: "ACTIVE" } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { data: true }
  });
  if (!media?.data) return NextResponse.json({ error: "That image is unavailable." }, { status: 404 });
  try {
    const image = await prepareSocialImage(media.data);
    return new Response(new Uint8Array(image.buffer), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=300, s-maxage=3600", "X-Content-Type-Options": "nosniff" }
    });
  } catch {
    return NextResponse.json({ error: "That image could not be prepared." }, { status: 422 });
  }
}
