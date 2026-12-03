import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdminApi } from "@/lib/social-admin-api";
import { evaluateSocialProduct } from "@/lib/social-drafts";

// Product picker for the draft builder: only approved, active products are searched, each flagged with its promotability.
export async function GET(request: Request) {
  const { response } = await requireAdminApi();
  if (response) return response;
  const query = new URL(request.url).searchParams.get("q")?.trim().slice(0, 80) ?? "";
  const products = await prisma.product.findMany({
    where: { isApproved: true, approvalStatus: "APPROVED", isActive: true, status: "ACTIVE", vendor: { isApproved: true }, ...(query ? { name: { contains: query, mode: "insensitive" } } : {}) },
    orderBy: { createdAt: "desc" }, take: 15, select: { id: true }
  });
  const results = await Promise.all(products.map(async ({ id }) => {
    const evaluated = await evaluateSocialProduct(prisma, id);
    if (!evaluated) return null;
    return evaluated.eligible
      ? { id, name: evaluated.content.title, price: evaluated.content.price, salePrice: evaluated.content.salePrice, currency: evaluated.content.currency, hasImage: evaluated.content.hasStoredImage, eligible: true as const }
      : { id, name: id, eligible: false as const, reason: evaluated.reasons[0] ?? "Not eligible." };
  }));
  return NextResponse.json({ products: results.filter((product) => product !== null) });
}
