import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { cjTrackingEffects } from "@/lib/cj/runtime";
import { DsbdApiError, dsbdCredentialStatus } from "@/lib/dropshipping-bd/client";
import { fetchAvailability, type DsbdCity } from "@/lib/dropshipping-bd/catalog";
import { catalogRowToProduct, DsbdImportError, importDsbdProduct, setDsbdPrice, unlockDsbdPrice } from "@/lib/dropshipping-bd/import";
import { DsbdBusyError } from "@/lib/dropshipping-bd/limiter";
import { DsbdOrderError, guessDsbdCity, resolveDsbdOrder, sendDsbdOrder, syncDsbdOrders } from "@/lib/dropshipping-bd/orders";
import { dsbdBlocked, dsbdCall, dsbdErrorText, dsbdEvent, dsbdSettings, guardDsbd } from "@/lib/dropshipping-bd/runtime";
import { refreshCities, syncCatalogPages, syncImportedProducts } from "@/lib/dropshipping-bd/sync";
import { assertSupplierStore, SUPPLIER_STORE_WHERE, SupplierStoreError } from "@/lib/supplier-payout";

export const maxDuration = 300;

/** Stores an import can go to: approved and marketplace-owned only (supplier payout safety). */
async function importStores() {
  const stores = await prisma.vendor.findMany({
    where: SUPPLIER_STORE_WHERE,
    select: { id: true, name: true, isMarketplaceOwned: true, user: { select: { role: true, isSubAdmin: true, name: true, email: true } }, _count: { select: { products: true } } },
    orderBy: { name: "asc" },
    take: 1000
  });
  const order = ["marketplace", "subadmin", "vendor"];
  return stores
    .map((store) => ({ id: store.id, name: store.name, kind: store.user && (store.user.role === "SUB_ADMIN" || store.user.isSubAdmin) ? "subadmin" : store.isMarketplaceOwned ? "marketplace" : "vendor", owner: store.user?.name ?? store.user?.email ?? null, products: store._count.products }))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : order.indexOf(a.kind) - order.indexOf(b.kind)));
}

const cachedCities = (value: unknown): DsbdCity[] => (Array.isArray(value) ? value as DsbdCity[] : []);

/** Error → HTTP response. Supplier messages are passed on (secrets redacted); nothing else leaks. */
function failure(error: unknown) {
  if (error instanceof DsbdBusyError) return NextResponse.json({ error: `The supplier allows 5 requests per minute. Try again in ${error.retryAfterSeconds} seconds.` }, { status: 429 });
  if (error instanceof DsbdApiError) {
    const text = error.kind === "auth" ? `The supplier rejected the API key or secret key (${error.message}). Check DROPSHIPPING_BD_API_KEY and DROPSHIPPING_BD_SECRET_KEY in Vercel.`
      : error.kind === "forbidden" ? `The reseller ID does not match the API key (${error.message}). Check DROPSHIPPING_BD_RESELLER_ID.`
        : error.kind === "rate_limit" ? "The supplier's limit of 5 requests per minute was reached. Try again in a minute."
          : error.message;
    return NextResponse.json({ error: text }, { status: error.kind === "rate_limit" ? 429 : 502 });
  }
  if (error instanceof DsbdImportError || error instanceof DsbdOrderError) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ error: dsbdErrorText(error) }, { status: 500 });
}

/** GET ?view=status | stores | cities | history. No supplier API call. */
export async function GET(request: Request) {
  const guard = await guardDsbd(request, "read", { mutation: false });
  if ("response" in guard) return guard.response;
  const view = new URL(request.url).searchParams.get("view") ?? "status";
  if (view === "stores") return NextResponse.json({ stores: await importStores() });
  const settings = await dsbdSettings(prisma);
  if (view === "cities") {
    if (!guard.actor.master) return NextResponse.json({ error: "Only the Master Admin can do this." }, { status: 403 });
    return NextResponse.json({ cities: cachedCities(settings.cities) });
  }
  if (view === "history") {
    const events = await prisma.dropshippingBdEvent.findMany({ orderBy: { createdAt: "desc" }, take: 100, select: { id: true, type: true, ok: true, message: true, productCode: true, productId: true, actorName: true, createdAt: true } });
    return NextResponse.json({ events });
  }
  return NextResponse.json({
    credentials: dsbdCredentialStatus(),
    blocked: await dsbdBlocked(prisma),
    lastConnectionOkAt: settings.lastConnectionOkAt, lastConnectionError: settings.lastConnectionError,
    lastCatalogSyncAt: settings.lastCatalogSyncAt, lastAvailabilitySyncAt: settings.lastAvailabilitySyncAt, lastOrderSyncAt: settings.lastOrderSyncAt
  });
}

const id = z.string().min(1).max(60);
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("test") }).strict(),
  z.object({
    action: z.literal("settings"),
    enabled: z.boolean().optional(),
    markupPercent: z.number().int().min(0).max(300).optional(),
    inStockQuantity: z.number().int().min(1).max(1000).optional(),
    defaultVendorId: id.nullable().optional()
  }).strict(),
  z.object({ action: z.literal("sync"), part: z.enum(["catalog", "products", "orders", "cities"]) }).strict(),
  z.object({
    action: z.literal("import"),
    codes: z.array(z.number().int().positive()).min(1).max(10),
    vendorId: id,
    categoryId: id.nullable().optional(),
    prices: z.record(z.string().regex(/^\d+$/), z.number().int().positive().max(10_000_000)).optional()
  }).strict(),
  z.object({ action: z.literal("price"), productId: id, price: z.number().int().positive().max(10_000_000).nullable() }).strict(),
  z.object({ action: z.literal("order-send"), orderId: id, cityId: z.number().int().positive(), subCityId: z.number().int().positive(), confirm: z.literal(true) }).strict(),
  z.object({ action: z.literal("order-resolve"), orderId: id, supplierOrderId: z.string().max(40).nullable() }).strict(),
  z.object({ action: z.literal("order-guess"), orderId: id }).strict()
]);

/** Sub-Admins may only import; everything else is the Master Admin's. */
const SUB_ADMIN_ACTIONS = new Set(["import"]);

export async function POST(request: Request) {
  const guard = await guardDsbd(request, "action", { limit: 240 });
  if ("response" in guard) return guard.response;
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request." }, { status: 400 });
  const input = parsed.data;
  const { actor } = guard;
  if (!actor.master && !SUB_ADMIN_ACTIONS.has(input.action)) return NextResponse.json({ error: "Only the Master Admin can do this." }, { status: 403 });
  const event = (type: Parameters<typeof dsbdEvent>[1]["type"], data: Omit<Parameters<typeof dsbdEvent>[1], "type" | "actorId" | "actorName">) => dsbdEvent(prisma, { type, actorId: actor.id, actorName: actor.name, ...data });

  if (input.action === "settings") {
    if (input.defaultVendorId) {
      try { await assertSupplierStore(prisma, input.defaultVendorId); } catch (error) {
        return NextResponse.json({ error: error instanceof SupplierStoreError ? error.message : "Choose an approved store." }, { status: 400 });
      }
    }
    const { action: _action, ...data } = input;
    await dsbdSettings(prisma);
    await prisma.dropshippingBdSettings.update({ where: { id: "default" }, data });
    await event("SETTINGS", { message: `Settings saved: ${Object.keys(data).join(", ") || "nothing changed"}.`, detail: data as Prisma.InputJsonValue });
    return NextResponse.json({ ok: true });
  }

  if (input.action === "price") {
    try {
      const settings = await dsbdSettings(prisma);
      const result = input.price === null ? await unlockDsbdPrice(prisma, input.productId, settings.markupPercent) : await setDsbdPrice(prisma, input.productId, input.price);
      await event("PRICE", { productId: input.productId, productCode: result.productCode, message: input.price === null ? `Automatic price restored: ৳${result.price}.` : `Selling price set to ৳${result.price} (kept by the sync).` });
      return NextResponse.json({ ok: true, ...result, locked: input.price !== null });
    } catch (error) { return failure(error); }
  }

  if (input.action === "order-resolve") {
    try {
      const result = await resolveDsbdOrder(prisma, input.orderId, input.supplierOrderId);
      await event("ORDER", { orderId: input.orderId, message: input.supplierOrderId ? `Recorded supplier order ${input.supplierOrderId.trim()} after checking the supplier panel.` : "Marked as not sent after checking the supplier panel." });
      return NextResponse.json({ ok: true, ...result });
    } catch (error) { return failure(error); }
  }

  if (input.action === "order-guess") {
    const [settings, order] = await Promise.all([dsbdSettings(prisma), prisma.order.findUnique({ where: { id: input.orderId }, select: { district: true, city: true, state: true, addressLine2: true } })]);
    if (!order) return NextResponse.json({ error: "Order not found." }, { status: 404 });
    return NextResponse.json({ ...guessDsbdCity(cachedCities(settings.cities), order), cities: cachedCities(settings.cities) });
  }

  // Everything below calls the supplier API.
  const blocked = await dsbdBlocked(prisma);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
  const call = dsbdCall(prisma);

  if (input.action === "test") {
    try {
      const cities = await refreshCities(prisma, call);
      await prisma.dropshippingBdSettings.update({ where: { id: "default" }, data: { lastConnectionOkAt: new Date(), lastConnectionError: null, lastError: null } });
      await event("CONNECTION", { message: `Connection test passed (${cities} delivery cities).` });
      return NextResponse.json({ connected: true, cities });
    } catch (error) {
      const response = failure(error);
      const message = ((await response.clone().json()) as { error: string }).error;
      await prisma.dropshippingBdSettings.update({ where: { id: "default" }, data: { lastConnectionError: message.slice(0, 500) } }).catch(() => undefined);
      await event("CONNECTION", { ok: false, message: `Connection test failed: ${message}` });
      return NextResponse.json({ connected: false, error: message }, { status: 200 });
    }
  }

  if (input.action === "sync") {
    try {
      const settings = await dsbdSettings(prisma);
      const result = input.part === "catalog" ? await syncCatalogPages(prisma, call, 2, new Date(), true)
        : input.part === "products" ? await syncImportedProducts(prisma, call, settings, 2, new Date(), true)
          : input.part === "orders" ? await syncDsbdOrders({ db: prisma, call, tracking: cjTrackingEffects() }, 2)
            : { cities: await refreshCities(prisma, call) };
      await event("SYNC", { message: `Manual ${input.part} sync: ${JSON.stringify(result)}` });
      return NextResponse.json({ ok: true, part: input.part, result });
    } catch (error) {
      await event("SYNC", { ok: false, message: `Manual ${input.part} sync failed: ${dsbdErrorText(error)}` });
      return failure(error);
    }
  }

  if (input.action === "import") {
    const settings = await dsbdSettings(prisma);
    const rows = await prisma.dropshippingBdCatalogItem.findMany({ where: { productCode: { in: input.codes } } });
    const byCode = new Map(rows.map((row) => [row.productCode, row]));
    let fresh;
    try {
      fresh = await fetchAvailability(call, input.codes); // one call for the whole selection
    } catch (error) { return failure(error); }
    const freshByCode = new Map(fresh.items.map((item) => [item.productCode, item]));
    const results = [];
    for (const code of input.codes) {
      const row = byCode.get(code);
      try {
        if (!row) throw new DsbdImportError("NOT_FOUND", "Not in the catalog copy yet. Run the catalog sync first.");
        if (fresh.notFound.includes(code)) throw new DsbdImportError("NOT_IMPORTABLE", "The supplier no longer has this product.");
        const imported = await importDsbdProduct({ db: prisma }, {
          product: catalogRowToProduct(row), fresh: freshByCode.get(code) ?? null, vendorId: input.vendorId, categoryId: input.categoryId ?? null,
          price: input.prices?.[String(code)] ?? null, markupPercent: settings.markupPercent, inStockQuantity: settings.inStockQuantity, actor
        });
        await event("IMPORT", { productCode: code, productId: imported.productId, message: `Imported “${imported.name}” into ${imported.store} at ৳${imported.price}${imported.published ? " (published)" : " (waiting for approval)"}.` });
        results.push({ code, ok: true, ...imported });
      } catch (error) {
        const message = error instanceof DsbdImportError ? error.message : dsbdErrorText(error);
        await event("IMPORT", { ok: false, productCode: code, message: `Import of ${code} failed: ${message}` });
        results.push({ code, ok: false, error: message });
      }
    }
    return NextResponse.json({ results });
  }

  if (input.action === "order-send") {
    const settings = await dsbdSettings(prisma);
    let cities = cachedCities(settings.cities);
    try {
      if (!cities.length) { await refreshCities(prisma, call); cities = cachedCities((await dsbdSettings(prisma)).cities); }
      const result = await sendDsbdOrder({ db: prisma, call, tracking: cjTrackingEffects() }, { orderId: input.orderId, cityId: input.cityId, subCityId: input.subCityId, cities, actorId: actor.id });
      await event("ORDER", { orderId: input.orderId, message: `Order sent to the supplier: ${result.supplierOrderId ?? "no ID returned"} (${result.status}).` });
      return NextResponse.json({ ok: true, ...result });
    } catch (error) {
      await event("ORDER", { ok: false, orderId: input.orderId, message: `Sending the order failed: ${error instanceof Error ? error.message : "error"}` });
      return failure(error);
    }
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
