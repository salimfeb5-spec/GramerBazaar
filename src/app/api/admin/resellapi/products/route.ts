import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { catalogRowToProduct, raImportProblems } from "@/lib/resellapi/import";
import { raDefaultPrice, raGross, raMinimumPrice } from "@/lib/resellapi/pricing";
import { cleanRaDescription } from "@/lib/resellapi/sanitize";
import { guardRa, raSettings } from "@/lib/resellapi/runtime";

const PER_PAGE = 24;

/**
 * ResellAPI catalog browser on the local copy (no API call):
 *   ?search=&category=&source=&stock=in&page=   products with cost, suggested and our price, stock and "already imported"
 *   ?view=filters                                categories and sources (from the API's lists and the catalog copy)
 *   ?slug=abc                                    one product's details (all images, variants, description)
 */
export async function GET(request: Request) {
  const guard = await guardRa(request, "browse", { mutation: false });
  if ("response" in guard) return guard.response;
  const params = new URL(request.url).searchParams;
  const settings = await raSettings(prisma);

  if (params.get("view") === "filters") {
    const [categories, sources] = await Promise.all([
      prisma.resellapiCatalogItem.groupBy({ by: ["category"], _count: { _all: true }, orderBy: { category: "asc" } }),
      prisma.resellapiCatalogItem.groupBy({ by: ["sourceSlug", "source"], _count: { _all: true }, orderBy: { source: "asc" } })
    ]);
    return NextResponse.json({
      categories: categories.filter((group) => group.category).map((group) => ({ name: group.category!, count: group._count._all })),
      sources: sources.filter((group) => group.sourceSlug).map((group) => ({ slug: group.sourceSlug!, name: group.source ?? group.sourceSlug!, count: group._count._all })),
      apiSources: Array.isArray(settings.sources) ? settings.sources : [],
      apiCategories: Array.isArray(settings.categories) ? settings.categories : []
    });
  }

  const slug = params.get("slug")?.trim().slice(0, 300);
  if (slug) {
    const row = await prisma.resellapiCatalogItem.findUnique({ where: { slug } });
    if (!row) return NextResponse.json({ error: "Product not found in the catalog copy." }, { status: 404 });
    const product = catalogRowToProduct(row);
    const selling = row.cost !== null ? raDefaultPrice(row.cost, row.suggestedPrice, settings.markupPercent) : null;
    return NextResponse.json({
      slug: row.slug, supplierId: row.supplierId, name: row.name, category: row.category, source: row.source, sourceProductId: row.sourceProductId,
      images: product.images, variants: product.variants, description: row.description ? cleanRaDescription(row.description, row.name) : null,
      cost: row.cost, suggestedPrice: row.suggestedPrice, minimumPrice: row.cost !== null ? raMinimumPrice(row.cost) : null, sellingPrice: selling,
      gross: selling !== null && row.cost !== null ? raGross(selling, row.cost) : null,
      inStock: row.inStock, stock: row.stock, status: row.status, updatedAt: row.supplierUpdatedAt, fetchedAt: row.fetchedAt, problems: raImportProblems(product)
    });
  }

  const page = Math.max(1, Math.min(1000, Number(params.get("page")) || 1));
  const search = params.get("search")?.trim().slice(0, 100);
  const category = params.get("category")?.trim().slice(0, 120);
  const source = params.get("source")?.trim().slice(0, 80);
  const where: Prisma.ResellapiCatalogItemWhereInput = {
    ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { slug: { contains: search, mode: "insensitive" } }] } : {}),
    ...(category ? { category } : {}),
    ...(source ? { sourceSlug: source } : {}),
    ...(params.get("stock") === "in" ? { NOT: { inStock: false } } : {})
  };
  const [total, rows] = await Promise.all([
    prisma.resellapiCatalogItem.count({ where }),
    prisma.resellapiCatalogItem.findMany({ where, orderBy: [{ supplierUpdatedAt: { sort: "desc", nulls: "last" } }, { fetchedAt: "desc" }], skip: (page - 1) * PER_PAGE, take: PER_PAGE })
  ]);
  const links = await prisma.resellapiProductLink.findMany({ where: { slug: { in: rows.map((row) => row.slug) } }, select: { slug: true, productId: true } });
  const imported = new Map(links.map((link) => [link.slug, link.productId]));
  return NextResponse.json({
    page, lastPage: Math.max(1, Math.ceil(total / PER_PAGE)), total,
    catalogTotal: settings.catalogTotal, catalogSyncedAt: settings.catalogFullSyncAt, catalogInProgress: settings.catalogPassStartedAt !== null,
    items: rows.map((row) => {
      const product = catalogRowToProduct(row);
      const selling = row.cost !== null ? raDefaultPrice(row.cost, row.suggestedPrice, settings.markupPercent) : null;
      return {
        slug: row.slug, name: row.name, image: product.images[0] ?? null, images: product.images.length, category: row.category, source: row.source,
        cost: row.cost, suggestedPrice: row.suggestedPrice, minimumPrice: row.cost !== null ? raMinimumPrice(row.cost) : null, sellingPrice: selling,
        gross: selling !== null && row.cost !== null ? raGross(selling, row.cost) : null,
        inStock: row.inStock, stock: row.stock, variants: product.variants.length, problems: raImportProblems(product), importedProductId: imported.get(row.slug) ?? null
      };
    })
  });
}
