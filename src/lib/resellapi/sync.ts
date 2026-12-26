/**
 * ResellAPI sync. Each run has a small call budget (default 6) and works through what is due:
 *
 *   1. Price & stock changes   hourly, GET /products/changes (latest 200, global). Imported products that changed
 *                              since the last run are queued for an immediate detail refresh.
 *   2. Imported products       GET /products/:slug, changed ones first, otherwise every 12 hours (one call each)
 *   3. Catalog copy            daily full pass of your My Products selection, 100 per page
 *
 * Rules: supplier cost, suggested price and stock are always updated; an admin-set (locked) selling price is
 * never changed; store ownership (vendorId) is never changed; products are never deleted — a product the
 * supplier stops is hidden and shown again when it comes back. If the key is rejected or the subscription has
 * expired (ResellAPI then hides products), the run stops and changes nothing: an expired plan is not a reason
 * to treat every product as gone.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { RaApiError, type RaCall } from "@/lib/resellapi/client";
import { fetchChanges, fetchProductDetail, fetchProductPage, type RaProduct } from "@/lib/resellapi/catalog";
import { raDefaultPrice, raMinimumPrice } from "@/lib/resellapi/pricing";

export const RA_CHANGES_MINUTES = 60;
export const RA_PRODUCT_SYNC_HOURS = 12;
export const RA_CATALOG_REFRESH_HOURS = 24;
const HOUR = 3_600_000;

type SyncSettings = { markupPercent: number; inStockQuantity: number };

/** What the supplier says about one product right now. null fields = not in the response, keep what we have. */
export type RaState = { found: boolean; cost: number | null; suggestedPrice: number | null; inStock: boolean | null; stock: number | null; status: string | null };
export const stateFromProduct = (item: RaProduct): RaState => ({ found: true, cost: item.cost, suggestedPrice: item.suggestedPrice, inStock: item.inStock, stock: item.stock, status: item.status });
const NOT_FOUND: RaState = { found: false, cost: null, suggestedPrice: null, inStock: false, stock: 0, status: null };

/** Errors that mean "we cannot see the catalog right now" — never a reason to hide products. */
export const raStopsRun = (error: unknown) => error instanceof RaApiError && ["auth", "subscription", "rate_limit", "server", "network", "config"].includes(error.kind);

/** Pure: what the sync does to one imported product. */
export function planProductUpdate(
  link: { priceLocked: boolean; hiddenBySync: boolean; costPrice: number; suggestedPrice: number | null },
  product: { price: number; status: string; stock: number },
  state: RaState,
  settings: SyncSettings
) {
  if (!state.found) {
    return { product: { stock: 0, ...(product.status === "ACTIVE" ? { status: "HIDDEN" as const } : {}) }, link: { hiddenBySync: link.hiddenBySync || product.status === "ACTIVE", syncStatus: "NOT_FOUND" } };
  }
  const cost = state.cost !== null && state.cost > 0 ? state.cost : link.costPrice;
  const suggested = state.suggestedPrice ?? link.suggestedPrice;
  const available = !(state.status && /inactive|unpublish|disabled|deleted|hidden/i.test(state.status));
  const inStock = state.inStock ?? (state.stock !== null ? state.stock > 0 : product.stock > 0);
  const sellable = available && inStock;
  const stock = !sellable ? 0 : state.stock !== null ? Math.min(10_000, state.stock) : product.stock > 0 ? product.stock : Math.max(1, settings.inStockQuantity);
  const productData: { stock: number; price?: number; status?: "HIDDEN" | "ACTIVE" } = { stock };
  let syncStatus = !available ? "UNAVAILABLE" : !inStock ? "OUT_OF_STOCK" : "OK";
  let hiddenBySync = link.hiddenBySync;
  if (!link.priceLocked) {
    const price = raDefaultPrice(cost, suggested, settings.markupPercent);
    if (price > 0 && price !== product.price) productData.price = price;
  } else if (product.price < raMinimumPrice(cost)) {
    // Never overwrite the admin's price; flag it so the Master Admin can review a sale below cost.
    syncStatus = "PRICE_BELOW_COST";
  }
  if (!available && product.status === "ACTIVE") { productData.status = "HIDDEN"; hiddenBySync = true; }
  if (available && link.hiddenBySync) { if (product.status === "HIDDEN") productData.status = "ACTIVE"; hiddenBySync = false; }
  return { product: productData, link: { costPrice: cost, suggestedPrice: suggested, hiddenBySync, syncStatus } };
}

/** Applies supplier states to the imported products with those slugs. */
export async function applyStates(db: PrismaClient, states: Map<string, RaState>, settings: SyncSettings) {
  if (!states.size) return { checked: 0, changed: 0 };
  const links = await db.resellapiProductLink.findMany({
    where: { slug: { in: [...states.keys()] } },
    select: { id: true, productId: true, slug: true, priceLocked: true, hiddenBySync: true, costPrice: true, suggestedPrice: true, syncStatus: true, variants: { select: { productVariantId: true } }, product: { select: { price: true, status: true, stock: true } } }
  });
  const now = new Date();
  let changed = 0;
  for (const link of links) {
    const plan = planProductUpdate(link, { price: Number(link.product.price), status: link.product.status, stock: link.product.stock }, states.get(link.slug)!, settings);
    const productData: Prisma.ProductUpdateInput = { stock: plan.product.stock };
    if ("price" in plan.product && plan.product.price !== undefined) { productData.price = plan.product.price; productData.vendorPrice = plan.product.price; }
    if ("status" in plan.product && plan.product.status) productData.status = plan.product.status;
    const variantIds = link.variants.map((variant) => variant.productVariantId).filter((id): id is string => Boolean(id));
    await db.$transaction([
      // vendorId is never part of this update: the store that owns the product keeps it.
      db.product.update({ where: { id: link.productId }, data: productData }),
      ...(variantIds.length && plan.product.stock === 0 ? [db.productVariant.updateMany({ where: { id: { in: variantIds } }, data: { stock: 0 } })] : []),
      db.resellapiProductLink.update({ where: { id: link.id }, data: { ...plan.link, lastSyncedAt: now, lastError: null } })
    ]);
    if (productData.price !== undefined || productData.status !== undefined || plan.product.stock !== link.product.stock || plan.link.syncStatus !== link.syncStatus) changed += 1;
  }
  return { checked: links.length, changed };
}

const catalogData = (item: RaProduct, now: Date) => ({
  supplierId: item.supplierId, name: item.name, category: item.category, categorySlug: item.categorySlug, source: item.source, sourceSlug: item.sourceSlug, sourceProductId: item.sourceProductId,
  cost: item.cost, suggestedPrice: item.suggestedPrice, inStock: item.inStock, stock: item.stock, status: item.status,
  images: item.images as Prisma.InputJsonValue, variants: item.variants as unknown as Prisma.InputJsonValue, description: item.description, supplierUpdatedAt: item.supplierUpdatedAt, fetchedAt: now
});

export async function storeCatalogProducts(db: PrismaClient, products: RaProduct[], settings: SyncSettings) {
  const now = new Date();
  for (const item of products) await db.resellapiCatalogItem.upsert({ where: { slug: item.slug }, create: { slug: item.slug, ...catalogData(item, now) }, update: catalogData(item, now) });
  return applyStates(db, new Map(products.map((item) => [item.slug, stateFromProduct(item)])), settings);
}

/**
 * Change feed → queue. The feed says a price or stock moved, but not which price, so imported products that
 * changed are marked due (lastSyncedAt = null) and re-read from the product detail. Stock status from the feed
 * also updates the catalog copy right away.
 */
export async function syncChanges(db: PrismaClient, call: RaCall, settings: { lastChangesSyncAt: Date | null }, now = new Date()) {
  const result = await fetchChanges(call, { limit: 200 });
  const fresh = result.changes.filter((change) => !settings.lastChangesSyncAt || !change.changedAt || change.changedAt > settings.lastChangesSyncAt);
  const slugs = [...new Set(fresh.map((change) => change.slug))];
  for (const change of fresh) if (change.inStock !== null) await db.resellapiCatalogItem.updateMany({ where: { slug: change.slug }, data: { inStock: change.inStock, fetchedAt: now } });
  const queued = slugs.length ? (await db.resellapiProductLink.updateMany({ where: { slug: { in: slugs } }, data: { lastSyncedAt: null } })).count : 0;
  await db.resellapiSettings.update({ where: { id: "default" }, data: { lastChangesSyncAt: now } });
  return { calls: 1, received: result.changes.length, fresh: fresh.length, queued };
}

/** Imported products whose last check is older than 12 hours, one detail call each (oldest first). */
export async function syncImportedProducts(db: PrismaClient, call: RaCall, settings: SyncSettings, maxCalls: number, now = new Date(), force = false) {
  const due = await db.resellapiProductLink.findMany({
    where: force ? {} : { OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: new Date(now.getTime() - RA_PRODUCT_SYNC_HOURS * HOUR) } }] },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } }, select: { slug: true }, take: Math.max(0, maxCalls)
  });
  let calls = 0; let checked = 0; let changed = 0; let notFound = 0;
  for (const { slug } of due) {
    let state: RaState;
    try {
      const { product } = await fetchProductDetail(call, slug);
      calls += 1;
      if (!product) continue;
      await db.resellapiCatalogItem.upsert({ where: { slug }, create: { slug, ...catalogData(product, now) }, update: catalogData(product, now) });
      state = stateFromProduct(product);
    } catch (error) {
      calls += 1;
      if (error instanceof RaApiError && error.kind === "not_found") { state = NOT_FOUND; notFound += 1; }
      else throw error;
    }
    const applied = await applyStates(db, new Map([[slug, state]]), settings);
    checked += applied.checked; changed += applied.changed;
  }
  if (calls) await db.resellapiSettings.update({ where: { id: "default" }, data: { lastDetailSyncAt: now } });
  return { calls, checked, changed, notFound };
}

/** Next catalog pages: a full pass, repeated daily. */
export async function syncCatalogPages(db: PrismaClient, call: RaCall, maxCalls: number, now = new Date(), force = false) {
  let settings = await db.resellapiSettings.findUniqueOrThrow({ where: { id: "default" } });
  const inPass = settings.catalogPassStartedAt !== null;
  const refreshDue = !settings.lastCatalogSyncAt || now.getTime() - settings.lastCatalogSyncAt.getTime() >= RA_CATALOG_REFRESH_HOURS * HOUR;
  if (!inPass && !refreshDue && !force) return { pages: 0, stored: 0, done: true };
  if (!inPass) settings = await db.resellapiSettings.update({ where: { id: "default" }, data: { catalogPassStartedAt: now, catalogNextPage: 1 } });
  let pages = 0; let stored = 0; let done = false;
  while (pages < maxCalls) {
    const page = settings.catalogNextPage;
    const result = await fetchProductPage(call, { page });
    pages += 1;
    await storeCatalogProducts(db, result.products, settings);
    stored += result.products.length;
    done = !result.hasMore || !result.products.length || page >= 2_000;
    settings = await db.resellapiSettings.update({
      where: { id: "default" },
      data: done
        ? { catalogNextPage: 1, catalogPassStartedAt: null, catalogFullSyncAt: now, lastCatalogSyncAt: now, catalogTotal: result.total ?? settings.catalogTotal }
        : { catalogNextPage: page + 1, catalogTotal: result.total ?? settings.catalogTotal }
    });
    if (done) break;
  }
  return { pages, stored, done };
}

export type RaSyncSummary = { calls: number; changes?: { received: number; fresh: number; queued: number }; products?: { checked: number; changed: number; notFound: number }; catalog?: { pages: number; stored: number; done: boolean }; stopped?: string; skipped: string[] };

/** One scheduled run with a call budget. Stops (changing nothing more) on auth/subscription/outage errors. */
export async function runRaSync(deps: { db: PrismaClient; call: RaCall }, options: { maxCalls?: number; now?: Date } = {}): Promise<RaSyncSummary> {
  const { db, call } = deps;
  const now = options.now ?? new Date();
  let budget = options.maxCalls ?? 6;
  const summary: RaSyncSummary = { calls: 0, skipped: [] };
  const settings = await db.resellapiSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });
  try {
    if (budget > 0 && (!settings.lastChangesSyncAt || now.getTime() - settings.lastChangesSyncAt.getTime() >= RA_CHANGES_MINUTES * 60_000)) {
      const result = await syncChanges(db, call, settings, now);
      summary.changes = { received: result.received, fresh: result.fresh, queued: result.queued }; budget -= result.calls; summary.calls += result.calls;
    }
    if (budget > 0) {
      const result = await syncImportedProducts(db, call, settings, Math.min(4, budget), now);
      summary.products = { checked: result.checked, changed: result.changed, notFound: result.notFound }; budget -= result.calls; summary.calls += result.calls;
    }
    if (budget > 0) {
      const result = await syncCatalogPages(db, call, budget, now);
      summary.catalog = result; summary.calls += result.pages;
    } else summary.skipped.push("catalog (call budget used)");
    await db.resellapiSettings.update({ where: { id: "default" }, data: { lastError: null } });
  } catch (error) {
    if (!raStopsRun(error)) throw error;
    const message = (error as RaApiError).message;
    summary.stopped = message;
    await db.resellapiSettings.update({ where: { id: "default" }, data: { lastError: message.slice(0, 500), ...((error as RaApiError).kind === "subscription" ? { subscriptionActive: false } : {}) } });
  }
  return summary;
}
