import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";

export async function DELETE(request: Request, { params }: { params: Promise<{ productId: string }> }) {
  const blocked = await protectMutation(request, { key: "wishlist-remove", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to manage saved products." }, { status: 401 });
  const { productId } = await params;
  try {
    const removed = await prisma.wishlistItem.deleteMany({ where: { userId: session.user.id, productId } });
    return removed.count ? NextResponse.json({ removed: true }) : NextResponse.json({ error: "That saved product was not found." }, { status: 404 });
  } catch (error) {
    console.error("Wishlist removal failed.", error);
    return NextResponse.json({ error: "We could not remove that favorite." }, { status: 500 });
  }
}
