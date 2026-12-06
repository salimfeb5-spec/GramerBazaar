import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardDropbazarAdmin } from "@/lib/dropbazar/admin-guard";
import { createDropbazarCall } from "@/lib/dropbazar/client";
import { listDropbazarProducts } from "@/lib/dropbazar/catalog";
import { importProblems } from "@/lib/dropbazar/import";
import { dropbazarSettings } from "@/lib/dropbazar/log";
import { dropbazarPrices } from "@/lib/dropbazar/pricing";
import { dropbazarBlocked } from "@/lib/dropbazar/runtime";

/** Supplier catalog browser: ?categoryId=&search=&page= with our selling price and "already imported". */
export async function GET(request: Request) {
  const guard = await guardDropbazarAdmin(request, "browse", { mutation: false });
  if ("response" in guard) return guard.response;
  const blocked = await dropbazarBlocked();
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
  const params = new URL(request.url).searchParams;
  const categoryId = Number(params.get("categoryId")) || undefined;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const search = params.get("search")?.trim().slice(0, 100) || undefined;
  try {
    const [result, settings] = await Promise.all([listDropbazarProducts(createDropbazarCall(), { categoryId, search, page, perPage: 30 }), dropbazarSettings()]);
    const links = await prisma.dropbazarProductLink.findMany({ where: { supplierId: { in: result.items.map((item) => item.id) } }, select: { supplierId: true, productId: true } });
    const imported = new Map(links.map((link) => [link.supplierId, link.productId]));
    return NextResponse.json({
      page: result.page, lastPage: result.lastPage, total: result.total,
      items: result.items.map((item) => ({
        id: item.id, title: item.title, image: item.images[0] ?? null, cost: item.cost, suggestedPrice: item.suggestedPrice, inStock: item.inStock,
        variants: item.variants.length, categories: item.categories.map((category) => category.name),
        sellingPrice: item.cost > 0 ? dropbazarPrices({ cost: item.cost, suggestedPrice: item.suggestedPrice, variants: [] }, settings.markupPercent).basePrice : null,
        problems: importProblems(item), importedProductId: imported.get(item.id) ?? null
      }))
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load DropBazar products." }, { status: 502 });
  }
}
