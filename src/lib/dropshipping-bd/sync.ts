/**
 * Dropshipping.com.bd sync. The supplier allows 5 API calls per minute in total, so every run has a
 * small call budget and works through the jobs that are due, in this order:
 *
 *   1. Order status        hourly, 50 supplier orders per call            (orders.ts)
 *   2. Imported products   every 6 hours, 100 product codes per call      (availability)
 *   3. Cities              weekly (needed to send orders)
 *   4. Catalog copy        full pass page by page, then every 6 hours with updated_since
 *
 * Rules: supplier cost and stock are always updated; an admin-set (locked) selling price is never
 * changed; store ownership (vendorId) is never changed; products the supplier stops are hidden and
 * shown again when they come back.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { DsbdCall } from "@/lib/dropshipping-bd/client";
import { fetchAvailability, fetchCities, fetchProductPage, type DsbdAvailability, type DsbdProduct } from "@/lib/dropshipping-bd/catalog";
import { dsbdDefaultPrice, dsbdMinimumPrice } from "@/lib/dropshipping-bd/pricing";

export const DSBD_PRODUCT_SYNC_HOURS = 6;
export const DSBD_CATALOG_REFRESH_HOURS = 6;
export const DSBD_CITIES_REFRESH_DAYS = 7;
const HOUR = 3_600_000;

export type DsbdSupplierState = {
  productCode: number;
  /** false = the supplier stopped the product (unavailable, unpublished or not found). */
  available: boolean;
  inStock: boolean;
  cost: number;
  suggestedPrice: number | null;
};

export function stateFromAvailability(item: DsbdAvailability): DsbdSupplierState {
  return { productCode: item.productCode, available: item.available && item.status !== "unpublished", inStock: item.inStock && item.status !== "stock_out", cost: item.cost, suggestedPrice: item.suggestedPrice };
}
export function stateFromProduct(item: DsbdProduct): DsbdSupplierState {
  return { productCode: item.productCode, available: item.available, inStock: item.inStock, cost: item.cost, suggestedPrice: item.suggestedPrice };
}

/** Pure: what the sync does to one imported product. */
export function planProductUpdate(
  link: { priceLocked: boolean; hiddenBySync: boolean; costPrice: number; suggestedPrice: number | null },
  product: { price: number; status: string; stock: number },
  state: DsbdSupplierState | null,
  settings: { markupPercent: number; inStockQuantity: number }
) {
  if (!state) {
    return { product: { stock: 0, ...(product.status === "ACTIVE" ? { status: "HIDDEN" as const } : {}) }, link: { hiddenBySync: link.hiddenBySync || product.status === "ACTIVE", syncStatus: "NOT_FOUND" } };
  }
  const cost = state.cost > 0 ? state.cost : link.costPrice;
  const suggested = state.suggestedPrice ?? link.suggestedPrice;
  const sellable = state.available && state.inStock;
  const stock = sellable ? Math.max(1, settings.inStockQuantity) : 0;
  const productData: { stock: number; price?: number; status?: "HIDDEN" | "ACTIVE" } = { stock };
  let syncStatus = !state.available ? "UNAVAILABLE" : !state.inStock ? "OUT_OF_STOCK" : "OK";
  let hiddenBySync = link.hiddenBySync;
  if (!link.priceLocked) {
    const price = dsbdDefaultPrice(cost, suggested, settings.markupPercent);
    if (price > 0 && price !== product.price) productData.price = price;
  } else if (product.price < dsbdMinimumPrice(cost)) {
    // Never overwrite the admin's price; flag it (the supplier would hold such an order for review).
    syncStatus = "PRICE_BELOW_MINIMUM";
  }
  if (!state.available && product.status === "ACTIVE") { productData.status = "HIDDEN"; hiddenBySync = true; }
  if (state.available && link.hiddenBySync) { if (product.status === "HIDDEN") productData.status = "ACTIVE"; hiddenBySync = false; }
  return { product: productData, link: { costPrice: cost, suggestedPrice: suggested, hiddenBySync, syncStatus } };
}

/** Applies supplier states to imported products (only those whose code is in the map; missing = not found). */
export async function applySupplierStates(db: PrismaClient, codes: number[], states: Map<number, DsbdSupplierState>, settings: { markupPercent: number; inStockQuantity: number }, options: { missingMeansNotFound: boolean }) {
  const links = await db.dropshippingBdProductLink.findMany({
    where: { productCode: { in: codes } },
    select: { id: true, productId: true, productCode: true, priceLocked: true, hiddenBySync: true, costPrice: true, suggestedPrice: true, syncStatus: true, variants: { select: { productVariantId: true } }, product: { select: { price: true, status: true, stock: true } } }
  });
  const now = new Date();
  let changed = 0;
  for (const link of links) {
    const state = states.get(link.productCode) ?? null;
    if (!state && !options.missingMeansNotFound) continue;
    const plan = planProductUpdate(link, { price: Number(link.product.price), status: link.product.status, stock: link.product.stock }, state, settings);
    const productData: Prisma.ProductUpdateInput = { stock: plan.product.stock };
    if ("price" in plan.product && plan.product.price !== undefined) { productData.price = plan.product.price; productData.vendorPrice = plan.product.price; }
    if ("status" in plan.product && plan.product.status) productData.status = plan.product.status;
    const variantIds = link.variants.map((variant) => variant.productVariantId).filter((id): id is string => Boolean(id));
    await db.$transaction([
      // vendorId is never part of this update: the store that owns the product keeps it.
      db.product.update({ where: { id: link.productId }, data: productData }),
      ...(variantIds.length ? [db.productVariant.updateMany({ where: { id: { in: variantIds } }, data: { stock: plan.product.stock } })] : []),
      db.dropshippingBdProductLink.update({ where: { id: link.id }, data: { ...plan.link, lastSyncedAt: now, lastError: null } })
    ]);
    if (productData.price !== undefined || productData.status !== undefined || plan.product.stock !== link.product.stock || plan.link.syncStatus !== link.syncStatus) changed += 1;
  }
  return { checked: links.length, changed };
}

/** Catalog page → local copy (and imported products on that page are updated for free). */
export async function storeCatalogPage(db: PrismaClient, products: DsbdProduct[], settings: { markupPercent: number; inStockQuantity: number }) {
  const now = new Date();
  for (const item of products) {
    const data = {
      supplierProductId: item.supplierProductId, name: item.name, category: item.category, thumbnail: item.thumbnail, images: item.images, variants: item.variants,
      details: item.details, cost: item.cost, suggestedPrice: item.suggestedPrice, available: item.available, inStock: item.inStock,
      status: item.available ? (item.inStock ? "active" : "stock_out") : "unpublished", videoUrl: item.videoUrl, imageVersion: item.imageVersion, supplierUpdatedAt: item.supplierUpdatedAt, fetchedAt: now
    };
    await db.dropshippingBdCatalogItem.upsert({ where: { productCode: item.productCode }, create: { productCode: item.productCode, ...data }, update: data });
  }
  const states = new Map(products.map((item) => [item.productCode, stateFromProduct(item)]));
  return applySupplierStates(db, [...states.keys()], states, settings, { missingMeansNotFound: false });
}

export type DsbdSyncSummary = { calls: number; orders?: unknown; products?: { checked: number; changed: number; notFound: number }; cities?: number; catalog?: { pages: number; stored: number; done: boolean }; skipped: string[] };

/** Imported products whose last check is older than 6 hours (oldest first), checked 100 per call. */
export async function syncImportedProducts(db: PrismaClient, call: DsbdCall, settings: { markupPercent: number; inStockQuantity: number }, maxCalls: number, now = new Date(), force = false) {
  const due = await db.dropshippingBdProductLink.findMany({
    where: force ? {} : { OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: new Date(now.getTime() - DSBD_PRODUCT_SYNC_HOURS * HOUR) } }] },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } }, select: { productCode: true }, take: 100 * Math.max(0, maxCalls)
  });
  const codes = due.map((row) => row.productCode);
  let calls = 0; let checked = 0; let changed = 0; let notFound = 0;
  for (let index = 0; index < codes.length; index += 100) {
    const batch = codes.slice(index, index + 100);
    const result = await fetchAvailability(call, batch);
    calls += 1;
    notFound += result.notFound.length;
    const states = new Map(result.items.map((item) => [item.productCode, stateFromAvailability(item)]));
    const applied = await applySupplierStates(db, batch, states, settings, { missingMeansNotFound: true });
    checked += applied.checked; changed += applied.changed;
  }
  if (calls) await db.dropshippingBdSettings.update({ where: { id: "default" }, data: { lastAvailabilitySyncAt: now } });
  return { calls, checked, changed, notFound };
}

export async function refreshCities(db: PrismaClient, call: DsbdCall, now = new Date()) {
  const cities = await fetchCities(call);
  if (cities.length) await db.dropshippingBdSettings.update({ where: { id: "default" }, data: { cities: cities as unknown as Prisma.InputJsonValue, lastCitiesSyncAt: now } });
  return cities.length;
}

/** Next catalog pages: a full pass first, then a refresh with updated_since every 6 hours. */
export async function syncCatalogPages(db: PrismaClient, call: DsbdCall, maxCalls: number, now = new Date(), force = false) {
  let settings = await db.dropshippingBdSettings.findUniqueOrThrow({ where: { id: "default" } });
  const inPass = settings.catalogPassStartedAt !== null;
  const refreshDue = !settings.lastCatalogSyncAt || now.getTime() - settings.lastCatalogSyncAt.getTime() >= DSBD_CATALOG_REFRESH_HOURS * HOUR;
  if (!inPass && !refreshDue && !force) return { pages: 0, stored: 0, done: true };
  if (!inPass) settings = await db.dropshippingBdSettings.update({ where: { id: "default" }, data: { catalogPassStartedAt: now, catalogNextPage: 1 } });
  let pages = 0; let stored = 0; let done = false;
  while (pages < maxCalls) {
    const page = settings.catalogNextPage;
    const result = await fetchProductPage(call, { page, updatedSince: settings.catalogFullSyncAt ? settings.catalogCursor : null });
    pages += 1;
    await storeCatalogPage(db, result.products, settings);
    stored += result.products.length;
    done = page >= result.lastPage || !result.products.length;
    settings = await db.dropshippingBdSettings.update({
      where: { id: "default" },
      data: done
        ? { catalogNextPage: 1, catalogPassStartedAt: null, catalogCursor: settings.catalogPassStartedAt ?? now, catalogFullSyncAt: settings.catalogFullSyncAt ?? now, lastCatalogSyncAt: now, ...(settings.catalogFullSyncAt ? {} : { catalogLastPage: result.lastPage, catalogTotal: result.total }) }
        : { catalogNextPage: page + 1, lastCatalogSyncAt: settings.lastCatalogSyncAt, ...(settings.catalogFullSyncAt ? {} : { catalogLastPage: result.lastPage, catalogTotal: result.total }) }
    });
    if (done) break;
  }
  return { pages, stored, done };
}

/** One scheduled run with a call budget (default 4 = one minute of the supplier's limit). */
export async function runDsbdSync(deps: { db: PrismaClient; call: DsbdCall; syncOrders?: (maxCalls: number) => Promise<{ calls: number }> }, options: { maxCalls?: number; now?: Date } = {}): Promise<DsbdSyncSummary> {
  const { db, call } = deps;
  const now = options.now ?? new Date();
  let budget = options.maxCalls ?? 4;
  const summary: DsbdSyncSummary = { calls: 0, skipped: [] };
  const settings = await db.dropshippingBdSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });

  if (deps.syncOrders && budget > 0 && (!settings.lastOrderSyncAt || now.getTime() - settings.lastOrderSyncAt.getTime() >= HOUR)) {
    const result = await deps.syncOrders(Math.min(2, budget));
    summary.orders = result; budget -= result.calls; summary.calls += result.calls;
  }
  if (budget > 0) {
    const result = await syncImportedProducts(db, call, settings, Math.min(2, budget), now);
    summary.products = { checked: result.checked, changed: result.changed, notFound: result.notFound }; budget -= result.calls; summary.calls += result.calls;
  }
  if (budget > 0 && (!settings.lastCitiesSyncAt || now.getTime() - settings.lastCitiesSyncAt.getTime() >= DSBD_CITIES_REFRESH_DAYS * 24 * HOUR)) {
    summary.cities = await refreshCities(db, call, now); budget -= 1; summary.calls += 1;
  }
  if (budget > 0) {
    const result = await syncCatalogPages(db, call, budget, now);
    summary.catalog = result; summary.calls += result.pages;
  } else summary.skipped.push("catalog (call budget used)");
  return summary;
}
