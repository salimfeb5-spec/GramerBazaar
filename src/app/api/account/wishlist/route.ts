import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";

const wishlistSchema = z.object({ productId: z.string().min(1).max(100) });

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "wishlist-add", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to save favorites." }, { status: 401 });
  const parsed = wishlistSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid product." }, { status: 400 });

  try {
    const product = await prisma.product.findFirst({
      where: {
        id: parsed.data.productId,
        isApproved: true,
        OR: [
          { status: "ACTIVE", isActive: true, stock: { gt: 0 } },
          { status: "SOLD", isActive: true }
        ]
      },
      select: { id: true }
    });
    if (!product) return NextResponse.json({ error: "That product is not available." }, { status: 404 });
    await prisma.wishlistItem.upsert({
      where: { userId_productId: { userId: session.user.id, productId: product.id } },
      update: {},
      create: { userId: session.user.id, productId: product.id }
    });
    return NextResponse.json({ saved: true });
  } catch (error) {
    console.error("Wishlist update failed.", error);
    return NextResponse.json({ error: "We could not save that favorite." }, { status: 500 });
  }
}
