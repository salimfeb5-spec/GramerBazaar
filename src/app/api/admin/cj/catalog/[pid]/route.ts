import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { CjImportError, planCjImport } from "@/lib/cj/import";
import { suggestCategory } from "@/lib/cj/product-mapper";
import { cjCall, cjProductToolsBlocked, describeCjError } from "@/lib/cj/service";

/** Admin-only import preview: variants, stock, warehouses, Bangladesh delivery options, video, cost and price (USD and BDT). */
export async function GET(request: Request, { params }: { params: Promise<{ pid: string }> }) {
  const guard = await guardCjAdmin(request, "preview", { mutation: false });
  if ("response" in guard) return guard.response;
  const blocked = await cjProductToolsBlocked();
  if (blocked) return NextResponse.json({ error: blocked }, { status: 400 });
  const { pid } = await params;
  if (!/^[A-Za-z0-9-]{6,64}$/.test(pid)) return NextResponse.json({ error: "Invalid CJ product id." }, { status: 400 });
  try {
    const { detail, inventory, freight, plan, videos, preferenceScore, alreadyImportedProductId } = await planCjImport({ db: prisma, call: cjCall }, pid);
    const categories = await prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });
    const first = detail.variants[0];
    return NextResponse.json({
      pid: detail.pid,
      name: detail.name,
      cleanTitle: plan.ok ? plan.title : null,
      sku: detail.sku,
      image: detail.images[0] ?? null,
      imageCount: detail.images.length,
      variantCount: detail.variants.length,
      importableVariants: plan.ok ? plan.variants.length : 0,
      usStock: plan.ok ? plan.usStockTotal : 0,
      warehouses: inventory.warehouses,
      sourceWarehouse: freight.sourceCountry,
      shippingOptions: freight.options.slice(0, 10),
      deliveryOptions: plan.ok ? plan.shippingOptions : [],
      bangladeshShipping: plan.ok && plan.shippingOptions.length > 0,
      hasVideo: videos.length > 0,
      videoCount: videos.length,
      preferenceScore,
      productWeightGrams: detail.productWeightGrams,
      packingWeightGrams: detail.packingWeightGrams,
      dimensionsMm: first?.lengthMm && first.widthMm && first.heightMm ? { length: first.lengthMm, width: first.widthMm, height: first.heightMm } : null,
      cjCategoryName: detail.categoryName,
      suggestedCategoryId: suggestCategory(detail.categoryName, categories),
      estimatedCost: plan.ok ? { product: plan.baseCost, productBdt: plan.baseCostBdt, shipping: plan.shippingCost, total: Math.round((plan.baseCost + plan.shippingCost) * 100) / 100 } : null,
      sellingPrice: plan.ok ? plan.basePrice : null,
      sellingPriceUsd: plan.ok ? plan.basePriceUsd : null,
      exchangeRate: plan.ok ? plan.exchangeRate : null,
      markupPercent: plan.ok ? plan.markupPercent : null,
      estimatedDelivery: plan.ok && plan.deliveryDaysMax ? { min: plan.deliveryDaysMin, max: plan.deliveryDaysMax } : null,
      importable: plan.ok && !alreadyImportedProductId,
      reason: alreadyImportedProductId ? "Already imported." : plan.ok ? null : plan.reason,
      alreadyImportedProductId
    });
  } catch (error) {
    if (error instanceof CjImportError) return NextResponse.json({ error: error.message, code: error.code }, { status: 404 });
    return NextResponse.json({ error: describeCjError(error) }, { status: 502 });
  }
}
