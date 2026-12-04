import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { searchCjProducts } from "@/lib/cj/catalog";
import { cjCall, cjProductToolsBlocked, describeCjError } from "@/lib/cj/service";
import { cjLog } from "@/lib/cj/log";

/** Admin-only CJ catalog search. Default: all warehouses (delivery to Bangladesh is checked per product). Video products first. */
export async function GET(request: Request) {
  const guard = await guardCjAdmin(request, "search", { mutation: false });
  if ("response" in guard) return guard.response;
  const blocked = await cjProductToolsBlocked();
  if (blocked) return NextResponse.json({ error: blocked }, { status: 400 });
  const params = new URL(request.url).searchParams;
  const warehouse = (params.get("warehouse") ?? "ALL").toUpperCase();
  const minStock = Number(params.get("minStock") ?? "1");
  try {
    const result = await searchCjProducts(cjCall, {
      keyword: params.get("keyword")?.slice(0, 100) ?? "",
      categoryId: params.get("categoryId")?.slice(0, 64) || undefined,
      page: Number(params.get("page") ?? "1") || 1,
      size: Number(params.get("size") ?? "20") || 20,
      countryCode: warehouse === "ALL" ? null : /^[A-Z]{2}$/.test(warehouse) ? warehouse : null,
      minStock: Number.isFinite(minStock) ? minStock : 1,
      videoOnly: params.get("videoOnly") === "1"
    });
    const imported = await prisma.cjProductLink.findMany({ where: { cjPid: { in: result.items.map((item) => item.pid) } }, select: { cjPid: true, productId: true } });
    const importedBy = new Map(imported.map((row) => [row.cjPid, row.productId]));
    return NextResponse.json({ ...result, warehouse, items: result.items.map((item) => ({ ...item, importedProductId: importedBy.get(item.pid) ?? null })) });
  } catch (error) {
    const message = describeCjError(error);
    await cjLog("API_ERROR", "ERROR", `Product search failed: ${message}`, { actorId: guard.session.user.id });
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
