import { NextResponse } from "next/server";
import { z } from "zod";
import { products as demoProducts } from "@/lib/catalog";
import { prisma } from "@/lib/prisma";
import { rateLimitRequest } from "@/lib/api-security";
import { productImageUrl } from "@/lib/media-urls";
import { productDescriptionText } from "@/lib/rich-text";

const querySchema = z.string().trim().min(2).max(80);

export async function GET(request: Request) {
  const blocked = await rateLimitRequest(request, { key: "search-suggestions", limit: 90, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = querySchema.safeParse(new URL(request.url).searchParams.get("q"));
  if (!parsed.success) return NextResponse.json({ products: [] });
  const query = parsed.data;

  if (!process.env.DATABASE_URL) {
    const needle = query.toLowerCase();
    return NextResponse.json({
      products: demoProducts.filter((product) =>
        [product.name, product.category, product.description].some((value) => value.toLowerCase().includes(needle))
      ).slice(0, 6)
    });
  }

  try {
    const matches = await prisma.product.findMany({
      where: {
        isApproved: true,
        AND: [
          { OR: [
            { status: "ACTIVE", isActive: true, stock: { gt: 0 } },
            { status: "SOLD", isActive: true }
          ] },
          { OR: [
            { name: { contains: query, mode: "insensitive" } },
            { description: { contains: query, mode: "insensitive" } },
            { category: { name: { contains: query, mode: "insensitive" } } }
          ] }
        ]
      },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        price: true,
        image: true,
        status: true,
        category: { select: { name: true } },
        reviews: { where: { status: "APPROVED" }, select: { rating: true } }
      },
      orderBy: [{ isFeatured: "desc" }, { createdAt: "desc" }],
      take: 6
    });

    return NextResponse.json({
      products: matches.map((product) => ({
        id: product.id,
        slug: product.slug,
        name: product.name,
        description: productDescriptionText(product.description),
        category: product.category.name,
        price: Number(product.price),
        rating: product.reviews.length
          ? product.reviews.reduce((sum, review) => sum + review.rating, 0) / product.reviews.length
          : 0,
        reviewCount: product.reviews.length,
        image: productImageUrl(product.id, product.image),
        status: product.status
      }))
    });
  } catch (error) {
    console.error("Could not load product search suggestions.", error);
    return NextResponse.json({ error: "Live suggestions are temporarily unavailable." }, { status: 503 });
  }
}
