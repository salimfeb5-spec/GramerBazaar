import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { RaApiError, raConfigured } from "@/lib/resellapi/client";
import { fetchCategories, fetchChanges, fetchProductDetail, fetchProductPage, fetchSources, fieldReport, type RaProduct } from "@/lib/resellapi/catalog";
import { catalogRowToProduct, importRaProduct, RaImportError, setRaPrice, unlockRaPrice } from "@/lib/resellapi/import";
import { RaBusyError } from "@/lib/resellapi/limiter";
import { guardRa, raBlocked, raCall, raErrorText, raEvent, raSettings } from "@/lib/resellapi/runtime";
import { storeCatalogProducts, syncCatalogPages, syncChanges, syncImportedProducts } from "@/lib/resellapi/sync";
import { assertSupplierStore, SUPPLIER_STORE_WHERE, SupplierStoreError } from "@/lib/supplier-payout";

export const maxDuration = 300;

/** Stores an import can go to: approved and marketplace-owned only (supplier payout safety). */
async function importStores() {
  const stores = await prisma.vendor.findMany({
    where: SUPPLIER_STORE_WHERE,
    select: { id: true, name: true, user: { select: { role: true, isSubAdmin: true, name: true, email: true } }, _count: { select: { products: true } } },
    orderBy: { name: "asc" },
    take: 1000
  });
  return stores.map((store) => ({ id: store.id, name: store.name, kind: store.user && (store.user.role === "SUB_ADMIN" || store.user.isSubAdmin) ? "subadmin" : "marketplace", owner: store.user?.name ?? store.user?.email ?? null, products: store._count.products }));
}

/** Error → HTTP response. ResellAPI messages are passed on (key redacted by the client); nothing else leaks. */
function failure(error: unknown) {
  if (error instanceof RaBusyError) return NextResponse.json({ error: `Too many ResellAPI requests this minute. Try again in ${error.retryAfterSeconds} seconds.` }, { status: 429 });
  if (error instanceof RaApiError) {
    const text = error.kind === "subscription" && !/expired|plan/i.test(error.message) ? `${error.message} The subscription may have expired, or this source is not in your plan.` : error.message;
    return NextResponse.json({ error: text, kind: error.kind }, { status: error.kind === "rate_limit" ? 429 : error.kind === "not_found" ? 404 : 502 });
  }
  if (error instanceof RaImportError) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ error: raErrorText(error) }, { status: 500 });
}

/** Detail over catalog row: the detail call is fresh; anything it does not return keeps the catalog value. */
function merge(detail: RaProduct | null, row: RaProduct | null): RaProduct | null {
  if (!detail) return row;
  if (!row) return detail;
  const out = { ...row } as Record<string, unknown>;
  for (const [key, value] of Object.entries(detail)) if (value !== null && !(Array.isArray(value) && !value.length)) out[key] = value;
  return out as RaProduct;
}

/** GET ?view=status | stores | history | orders. No ResellAPI call. */
export async function GET(request: Request) {
  const guard = await guardRa(request, "read", { mutation: false });
  if ("response" in guard) return guard.response;
  const view = new URL(request.url).searchParams.get("view") ?? "status";
  if (view === "stores") return NextResponse.json({ stores: await importStores() });
  if (view === "history") {
    const events = await prisma.resellapiEvent.findMany({ orderBy: { createdAt: "desc" }, take: 100, select: { id: true, type: true, ok: true, message: true, slug: true, productId: true, actorName: true, createdAt: true } });
    return NextResponse.json({ events });
  }
  const settings = await raSettings(prisma);
  const [imported, byStatus] = await Promise.all([
    prisma.resellapiProductLink.count(),
    prisma.resellapiProductLink.groupBy({ by: ["syncStatus"], _count: { _all: true } })
  ]);
  return NextResponse.json({
    configured: raConfigured(),
    blocked: await raBlocked(prisma),
    lastConnectionOkAt: settings.lastConnectionOkAt, lastConnectionError: settings.lastConnectionError, lastError: settings.lastError,
    subscription: { active: settings.subscriptionActive, plan: settings.subscriptionPlan, expiresAt: settings.subscriptionExpiresAt },
    fieldReport: settings.fieldReport,
    lastChangesSyncAt: settings.lastChangesSyncAt, lastDetailSyncAt: settings.lastDetailSyncAt, lastCatalogSyncAt: settings.lastCatalogSyncAt,
    catalogInProgress: settings.catalogPassStartedAt !== null, catalogTotal: settings.catalogTotal,
    imported, syncStatus: Object.fromEntries(byStatus.map((row) => [row.syncStatus, row._count._all]))
  });
}

const id = z.string().min(1).max(60);
const slug = z.string().min(1).max(300);
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("test") }).strict(),
  z.object({
    action: z.literal("settings"),
    enabled: z.boolean().optional(),
    markupPercent: z.number().int().min(0).max(300).optional(),
    inStockQuantity: z.number().int().min(1).max(1000).optional(),
    defaultVendorId: id.nullable().optional()
  }).strict(),
  z.object({ action: z.literal("sync"), part: z.enum(["catalog", "products", "changes"]) }).strict(),
  z.object({ action: z.literal("search"), search: z.string().trim().min(1).max(100), page: z.number().int().min(1).max(500).optional() }).strict(),
  z.object({
    action: z.literal("import"),
    slugs: z.array(slug).min(1).max(10),
    vendorId: id,
    categoryId: id.nullable().optional(),
    prices: z.record(z.string().max(300), z.number().int().positive().max(10_000_000)).optional()
  }).strict(),
  z.object({ action: z.literal("price"), productId: id, price: z.number().int().positive().max(10_000_000).nullable() }).strict()
]);

/** Sub-Admins may search the live API and import; everything else is the Master Admin's. */
const SUB_ADMIN_ACTIONS = new Set(["import", "search"]);

export async function POST(request: Request) {
  const guard = await guardRa(request, "action", { limit: 240 });
  if ("response" in guard) return guard.response;
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request." }, { status: 400 });
  const input = parsed.data;
  const { actor } = guard;
  if (!actor.master && !SUB_ADMIN_ACTIONS.has(input.action)) return NextResponse.json({ error: "Only the Master Admin can do this." }, { status: 403 });
  const event = (type: Parameters<typeof raEvent>[1]["type"], data: Omit<Parameters<typeof raEvent>[1], "type" | "actorId" | "actorName">) => raEvent(prisma, { type, actorId: actor.id, actorName: actor.name, ...data });

  if (input.action === "settings") {
    if (input.defaultVendorId) {
      try { await assertSupplierStore(prisma, input.defaultVendorId); } catch (error) {
        return NextResponse.json({ error: error instanceof SupplierStoreError ? error.message : "Choose an approved store." }, { status: 400 });
      }
    }
    const { action: _action, ...data } = input;
    await raSettings(prisma);
    await prisma.resellapiSettings.update({ where: { id: "default" }, data });
    await event("SETTINGS", { message: `Settings saved: ${Object.keys(data).join(", ") || "nothing changed"}.`, detail: data as Prisma.InputJsonValue });
    return NextResponse.json({ ok: true });
  }

  if (input.action === "price") {
    try {
      const settings = await raSettings(prisma);
      const result = input.price === null ? await unlockRaPrice(prisma, input.productId, settings.markupPercent) : await setRaPrice(prisma, input.productId, input.price);
      await event("PRICE", { productId: input.productId, slug: result.slug, message: input.price === null ? `Automatic price restored: ৳${result.price}.` : `Selling price set to ৳${result.price} (kept by the sync).` });
      return NextResponse.json({ ok: true, ...result, locked: input.price !== null });
    } catch (error) { return failure(error); }
  }

  // Everything below calls ResellAPI (server-side only; the key never leaves the server).
  const blocked = await raBlocked(prisma);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
  const call = raCall(prisma);

  if (input.action === "test") {
    const steps: Array<{ endpoint: string; ok: boolean; note: string }> = [];
    const step = async <T,>(endpoint: string, run: () => Promise<T>, note: (value: T) => string, optional = false) => {
      try { const value = await run(); steps.push({ endpoint, ok: true, note: note(value) }); return value; } catch (error) {
        if (optional && error instanceof RaApiError && error.kind === "not_found") { steps.push({ endpoint, ok: true, note: "not offered for this key" }); return null; }
        steps.push({ endpoint, ok: false, note: error instanceof Error ? error.message : "failed" });
        if (error instanceof RaApiError && (error.kind === "auth" || error.kind === "network" || error.kind === "config")) throw error;
        return null;
      }
    };
    try {
      const sources = await step("GET /sources", () => fetchSources(call), (value) => `${value.length} sources: ${value.map((source) => `${source.name}${source.productCount !== null ? ` (${source.productCount} selected)` : ""}`).join(", ")}`);
      const categories = await step("GET /categories", () => fetchCategories(call), (value) => `${value.length} categories`);
      const page = await step("GET /products", () => fetchProductPage(call, { page: 1, limit: 10 }), (value) => value.products.length ? `${value.total ?? value.products.length} products selected in My Products` : `no products returned${value.message ? ` — ${value.message}` : ""}. Select products in ResellAPI → My Products.`);
      const first = page?.products[0];
      const detail = first ? await step(`GET /products/${first.slug}`, () => fetchProductDetail(call, first.slug), (value) => value.product ? "product detail returned" : "no product in response") : null;
      await step("GET /products/changes", () => fetchChanges(call, { limit: 20 }), (value) => `${value.changes.length} recent changes`);
      if (page?.products.length) await storeCatalogProducts(prisma, page.products, await raSettings(prisma));
      // No products returned (empty My Products selection): nothing to inspect, so keep the last real report.
      const report = page?.rawRows.length ? { list: fieldReport(page.rawRows), detail: fieldReport(detail?.raw ? [detail.raw] : []), checkedAt: new Date().toISOString() } : null;
      const ok = steps.every((entry) => entry.ok);
      await prisma.resellapiSettings.update({
        where: { id: "default" },
        data: {
          ...(ok ? { lastConnectionOkAt: new Date(), lastConnectionError: null, lastError: null } : { lastConnectionError: steps.filter((entry) => !entry.ok).map((entry) => `${entry.endpoint}: ${entry.note}`).join("; ").slice(0, 500) }),
          ...(report ? { fieldReport: report as unknown as Prisma.InputJsonValue } : {}),
          ...(sources ? { sources: sources as unknown as Prisma.InputJsonValue } : {}),
          ...(categories ? { categories: categories as unknown as Prisma.InputJsonValue } : {}),
          // The plan is active when the key is accepted (expired plans get 403 SUBSCRIPTION_EXPIRED on every call).
          ...(ok ? { subscriptionActive: true } : {})
        }
      });
      await event("CONNECTION", { ok, message: ok ? "Connection test passed." : `Connection test found problems: ${steps.filter((entry) => !entry.ok).map((entry) => entry.endpoint).join(", ")}.`, detail: { steps, missingList: report?.list.required.filter((field) => !field.present).map((field) => field.field) ?? null } as Prisma.InputJsonValue });
      return NextResponse.json({ connected: ok, steps, fieldReport: report });
    } catch (error) {
      const response = failure(error);
      const message = ((await response.clone().json()) as { error: string }).error;
      await prisma.resellapiSettings.update({ where: { id: "default" }, data: { lastConnectionError: message.slice(0, 500), ...(error instanceof RaApiError && error.kind === "subscription" ? { subscriptionActive: false } : {}) } }).catch(() => undefined);
      await event("CONNECTION", { ok: false, message: `Connection test failed: ${message}` });
      return NextResponse.json({ connected: false, error: message, steps }, { status: 200 });
    }
  }

  if (input.action === "search") {
    try {
      const result = await fetchProductPage(call, { page: input.page ?? 1, search: input.search, limit: 100 });
      await storeCatalogProducts(prisma, result.products, await raSettings(prisma));
      return NextResponse.json({ ok: true, stored: result.products.length, total: result.total, message: result.message });
    } catch (error) { return failure(error); }
  }

  if (input.action === "sync") {
    try {
      const settings = await raSettings(prisma);
      const result = input.part === "catalog" ? await syncCatalogPages(prisma, call, 3, new Date(), true)
        : input.part === "products" ? await syncImportedProducts(prisma, call, settings, 5, new Date(), true)
          : await syncChanges(prisma, call, settings);
      await event("SYNC", { message: `Manual ${input.part} sync: ${JSON.stringify(result)}` });
      return NextResponse.json({ ok: true, part: input.part, result });
    } catch (error) {
      await event("SYNC", { ok: false, message: `Manual ${input.part} sync failed: ${raErrorText(error)}` });
      return failure(error);
    }
  }

  if (input.action === "import") {
    const settings = await raSettings(prisma);
    const rows = await prisma.resellapiCatalogItem.findMany({ where: { slug: { in: input.slugs } } });
    const bySlug = new Map(rows.map((row) => [row.slug, row]));
    const results = [];
    for (const productSlug of [...new Set(input.slugs)]) {
      try {
        // Fresh detail (cost, stock, images, variants) right before import — one call per product.
        let detail: RaProduct | null = null;
        try { detail = (await fetchProductDetail(call, productSlug)).product; } catch (error) {
          if (error instanceof RaApiError && error.kind === "not_found") throw new RaImportError("NOT_IMPORTABLE", "ResellAPI no longer has this product.");
          throw error;
        }
        const row = bySlug.get(productSlug);
        const product = merge(detail, row ? catalogRowToProduct(row) : null);
        if (!product) throw new RaImportError("NOT_FOUND", "Product not found.");
        const imported = await importRaProduct({ db: prisma }, {
          product, vendorId: input.vendorId, categoryId: input.categoryId ?? null,
          price: input.prices?.[productSlug] ?? null, markupPercent: settings.markupPercent, inStockQuantity: settings.inStockQuantity, actor
        });
        await event("IMPORT", { slug: productSlug, productId: imported.productId, message: `Imported “${imported.name}” into ${imported.store} at ৳${imported.price} (supplier cost ৳${imported.cost})${imported.published ? " (published)" : " (waiting for approval)"}.` });
        results.push({ slug: productSlug, ok: true, ...imported });
      } catch (error) {
        const message = error instanceof RaImportError ? error.message : error instanceof RaApiError || error instanceof RaBusyError ? ((await failure(error).json()) as { error: string }).error : raErrorText(error);
        await event("IMPORT", { ok: false, slug: productSlug, message: `Import of ${productSlug} failed: ${message}` });
        results.push({ slug: productSlug, ok: false, error: message });
        if (error instanceof RaApiError && ["auth", "subscription", "network", "rate_limit"].includes(error.kind)) break;
        if (error instanceof RaBusyError) break;
      }
    }
    return NextResponse.json({ results });
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
