import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardDropbazarAdmin } from "@/lib/dropbazar/admin-guard";
import { createDropbazarCall, DropbazarApiError } from "@/lib/dropbazar/client";
import { listDropbazarCategories } from "@/lib/dropbazar/catalog";
import { DropbazarImportError, importDropbazarProduct } from "@/lib/dropbazar/import";
import { dropbazarLog, dropbazarSettings } from "@/lib/dropbazar/log";
import { forwardDropbazarOrder, syncDropbazarOrder } from "@/lib/dropbazar/orders";
import { dropbazarBlocked, dropbazarOrderDeps, runDropbazarSync } from "@/lib/dropbazar/runtime";
import { assertSupplierStore, SUPPLIER_STORE_WHERE, SupplierStoreError } from "@/lib/supplier-payout";

export const maxDuration = 300;

/** Prisma errors are long (they print the whole query); keep the last line, which states the problem. */
const errorText = (error: unknown) => {
  if (!(error instanceof Error)) return "Unexpected error.";
  const lines = error.message.split("\n").map((line) => line.trim()).filter(Boolean);
  return (/^Invalid `prisma\./.test(lines[0] ?? "") ? `Database rejected the product: ${lines[lines.length - 1]}` : error.message).slice(0, 400);
};

/** Approved stores an import can go to (marketplace-owned and Sub-Admin stores first). */
async function importStores() {
  const stores = await prisma.vendor.findMany({
    // Supplier payout safety: imports only into marketplace-owned stores.
    where: SUPPLIER_STORE_WHERE,
    select: { id: true, name: true, isMarketplaceOwned: true, user: { select: { role: true, isSubAdmin: true, name: true, email: true } }, _count: { select: { products: true } } },
    orderBy: { name: "asc" },
    take: 1000
  });
  return stores
    .map((store) => ({ id: store.id, name: store.name, kind: store.user && (store.user.role === "SUB_ADMIN" || store.user.isSubAdmin) ? "subadmin" : store.isMarketplaceOwned ? "marketplace" : "vendor", owner: store.user?.name ?? store.user?.email ?? null, products: store._count.products }))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : ["marketplace", "subadmin", "vendor"].indexOf(a.kind) - ["marketplace", "subadmin", "vendor"].indexOf(b.kind)));
}

/** GET ?view=stores (connection test + wallet) | ?view=categories. */
export async function GET(request: Request) {
  const guard = await guardDropbazarAdmin(request, "read", { mutation: false });
  if ("response" in guard) return guard.response;
  const view = new URL(request.url).searchParams.get("view") ?? "status";
  if (view === "stores") return NextResponse.json({ stores: await importStores() });
  const blocked = await dropbazarBlocked();
  if (blocked) return NextResponse.json({ connected: false, error: blocked });
  const call = createDropbazarCall();
  try {
    if (view === "categories") return NextResponse.json({ categories: await listDropbazarCategories(call) });
    const wallet = await call<Record<string, unknown>>("/wallet");
    return NextResponse.json({ connected: true, wallet });
  } catch (error) {
    const status = error instanceof DropbazarApiError ? error.status : 0;
    return NextResponse.json({ connected: false, error: errorText(error), status });
  }
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("settings"),
    enabled: z.boolean().optional(),
    markupPercent: z.number().int().min(0).max(300).optional(),
    autoImportCategoryIds: z.array(z.number().int().positive()).max(50).optional(),
    autoImportPerRun: z.number().int().min(0).max(100).optional(),
    autoForwardOrders: z.boolean().optional(),
    defaultVendorId: z.string().min(1).max(60).nullable().optional()
  }).strict(),
  z.object({ action: z.literal("reassign"), productIds: z.array(z.string().min(1).max(60)).min(1).max(200), vendorId: z.string().min(1).max(60) }).strict(),
  z.object({ action: z.literal("sync"), parts: z.array(z.enum(["orders", "status", "catalog", "import"])).optional() }).strict(),
  z.object({ action: z.literal("import"), supplierIds: z.array(z.number().int().positive()).min(1).max(20), categoryId: z.string().max(60).nullable().optional(), draft: z.boolean().optional(), vendorId: z.string().min(1).max(60).nullable().optional() }).strict(),
  z.object({ action: z.enum(["order-send", "order-sync", "order-dismiss"]), id: z.string().min(1).max(60) }).strict()
]);

export async function POST(request: Request) {
  const guard = await guardDropbazarAdmin(request, "action");
  if ("response" in guard) return guard.response;
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request." }, { status: 400 });
  const input = parsed.data;
  const actor = guard.session.user.id;

  if (input.action === "settings" && input.defaultVendorId) {
    try { await assertSupplierStore(prisma, input.defaultVendorId); } catch (error) {
      return NextResponse.json({ error: error instanceof SupplierStoreError ? error.message : "Choose an approved store." }, { status: 400 });
    }
  }
  if (input.action === "reassign") {
    let store: { id: string; name: string };
    try { store = await assertSupplierStore(prisma, input.vendorId); } catch (error) {
      return NextResponse.json({ error: error instanceof SupplierStoreError ? error.message : "Choose an approved store." }, { status: 400 });
    }
    // Only DropBazar-imported products can be moved here.
    const moved = await prisma.product.updateMany({ where: { id: { in: input.productIds }, dropbazarLink: { isNot: null } }, data: { vendorId: store.id, adminModifiedById: actor, adminModifiedAt: new Date() } });
    await dropbazarLog("INFO", `Admin ${actor} moved ${moved.count} imported product(s) to store "${store.name}".`);
    return NextResponse.json({ moved: moved.count, store: store.name });
  }
  if (input.action === "settings") {
    await dropbazarSettings();
    const { action: _action, ...data } = input;
    void _action;
    const settings = await prisma.dropbazarSettings.update({ where: { id: "default" }, data });
    await dropbazarLog("INFO", `Settings changed by admin ${actor}.`, data);
    return NextResponse.json({ settings });
  }
  if (input.action === "order-dismiss") {
    await prisma.dropbazarOrder.update({ where: { id: input.id }, data: { status: "CANCELLED", attentionReason: `Handled manually by an admin (${new Date().toISOString().slice(0, 10)}).` } });
    return NextResponse.json({ ok: true });
  }

  const blocked = await dropbazarBlocked();
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
  try {
    if (input.action === "sync") return NextResponse.json(await runDropbazarSync({ budgetMs: 200_000, parts: input.parts }));
    if (input.action === "order-send") {
      const row = await prisma.dropbazarOrder.findUnique({ where: { id: input.id }, select: { supplierOrderId: true } });
      if (!row) return NextResponse.json({ error: "Order not found." }, { status: 404 });
      if (!row.supplierOrderId) await prisma.dropbazarOrder.update({ where: { id: input.id }, data: { status: "QUEUED", attempts: 0, attentionReason: null } });
      return NextResponse.json(await forwardDropbazarOrder(dropbazarOrderDeps(), input.id));
    }
    if (input.action === "order-sync") return NextResponse.json(await syncDropbazarOrder(dropbazarOrderDeps(), input.id));
    if (input.action !== "import") return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    const settings = await dropbazarSettings();
    const call = createDropbazarCall();
    const results = [];
    for (const supplierId of input.supplierIds) {
      try {
        const result = await importDropbazarProduct({ db: prisma, call }, { supplierId, categoryId: input.categoryId ?? null, draft: input.draft ?? false, actorId: actor, markupPercent: settings.markupPercent, vendorId: input.vendorId ?? null });
        results.push({ supplierId, ok: true, productId: result.productId, created: result.created, name: "name" in result ? result.name : null, price: "price" in result ? result.price : null });
      } catch (error) {
        const message = error instanceof DropbazarImportError || error instanceof DropbazarApiError ? error.message : errorText(error);
        results.push({ supplierId, ok: false, error: message });
        await dropbazarLog("ERROR", `Import failed for supplier product ${supplierId}: ${message}`, error instanceof Error ? error.stack : undefined);
      }
    }
    await dropbazarLog("INFO", `Admin import: ${results.filter((row) => row.ok).length}/${results.length} product(s).`);
    return NextResponse.json({ results });
  } catch (error) {
    await dropbazarLog("ERROR", `Admin action ${input.action} failed: ${errorText(error)}`);
    return NextResponse.json({ error: errorText(error) }, { status: 502 });
  }
}
