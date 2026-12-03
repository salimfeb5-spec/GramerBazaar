import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return new Response(null, { status: 401 });
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { imageData: true, imageType: true }
  });
  if (!user?.imageData || !user.imageType || !["image/jpeg", "image/png", "image/webp"].includes(user.imageType)) {
    return new Response(null, { status: 404 });
  }
  return new Response(user.imageData, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": user.imageType,
      "X-Content-Type-Options": "nosniff"
    }
  });
}
