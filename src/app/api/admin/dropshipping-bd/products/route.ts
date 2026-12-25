import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { catalogRowToProduct, dsbdImportProblems } from "@/lib/dropshipping-bd/import";
import { dsbdDefaultPrice, dsbdMinimumPrice } from "@/lib/dropshipping-bd/pricing";
import { cleanDsbdDescription } from "@/lib/dropshipping-bd/sanitize";
import { dsbdSettings, guardDsbd } from "@/lib/dropshipping-bd/runtime";

const PER_PAGE = 24;

/**
 * Supplier catalog browser on the local copy (no supplier API call):
 *   ?search=&category=&stock=in&page=   products with cost, suggested and our price, stock and "already imported"
 *   ?view=categories                    supplier categories with product counts
 *   ?code=123                           one product's details (all images, variants, description)
 */
export async function GET(request: Request) {
  const guard = await guardDsbd(request, "browse", { mutation: false });
  if ("response" in guard) return guard.response;
  const params = new URL(request.url).searchParams;

  if (params.get("view") === "categories") {
    const groups = await prisma.dropshippingBdCatalogItem.groupBy({ by: ["category"], _count: { _all: true }, orderBy: { category: "asc" } });
    return NextResponse.json({ categories: groups.filter((group) => group.category).map((group) => ({ name: group.category!, count: group._count._all })) });
  }

  const settings = await dsbdSettings(prisma);
  const code = Number(params.get("code"));
  if (Number.isInteger(code) && code > 0) {
    const row = await prisma.dropshippingBdCatalogItem.findUnique({ where: { productCode: code } });
    if (!row) return NextResponse.json({ error: "Product not found in the catalog copy." }, { status: 404 });
    const product = catalogRowToProduct(row);
    return NextResponse.json({
      code: row.productCode, name: row.name, category: row.category, images: product.images, variants: product.variants,
      description: cleanDsbdDescription(row.details ?? "", row.name), cost: row.cost, suggestedPrice: row.suggestedPrice,
      minimumPrice: dsbdMinimumPrice(row.cost), sellingPrice: dsbdDefaultPrice(row.cost, row.suggestedPrice, settings.markupPercent),
      available: row.available, inStock: row.inStock, updatedAt: row.supplierUpdatedAt, fetchedAt: row.fetchedAt
    });
  }

  const page = Math.max(1, Math.min(1000, Number(params.get("page")) || 1));
  const search = params.get("search")?.trim().slice(0, 100);
  const category = params.get("category")?.trim().slice(0, 120);
  const where: Prisma.DropshippingBdCatalogItemWhereInput = {
    ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, ...(/^\d+$/.test(search) ? [{ productCode: Number(search) }] : [])] } : {}),
    ...(category ? { category } : {}),
    ...(params.get("stock") === "in" ? { available: true, inStock: true } : {})
  };
  const [total, rows] = await Promise.all([
    prisma.dropshippingBdCatalogItem.count({ where }),
    prisma.dropshippingBdCatalogItem.findMany({ where, orderBy: [{ supplierUpdatedAt: { sort: "desc", nulls: "last" } }, { productCode: "desc" }], skip: (page - 1) * PER_PAGE, take: PER_PAGE })
  ]);
  const links = await prisma.dropshippingBdProductLink.findMany({ where: { productCode: { in: rows.map((row) => row.productCode) } }, select: { productCode: true, productId: true } });
  const imported = new Map(links.map((link) => [link.productCode, link.productId]));
  return NextResponse.json({
    page, lastPage: Math.max(1, Math.ceil(total / PER_PAGE)), total,
    catalogTotal: settings.catalogTotal, catalogSyncedAt: settings.catalogFullSyncAt, catalogInProgress: settings.catalogPassStartedAt !== null,
    items: rows.map((row) => {
      const product = catalogRowToProduct(row);
      return {
        code: row.productCode, name: row.name, image: product.images[0] ?? null, images: product.images.length, category: row.category,
        cost: row.cost, suggestedPrice: row.suggestedPrice, minimumPrice: dsbdMinimumPrice(row.cost), sellingPrice: dsbdDefaultPrice(row.cost, row.suggestedPrice, settings.markupPercent),
        available: row.available, inStock: row.inStock, variants: product.variants.length, problems: dsbdImportProblems(product), importedProductId: imported.get(row.productCode) ?? null
      };
    })
  });
}
