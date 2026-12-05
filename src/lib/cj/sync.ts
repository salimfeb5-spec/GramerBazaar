/**
 * Manual (and later scheduled) synchronization of imported CJ products.
 *   stock   → source-warehouse stock per variant → ProductVariant.stock / Product.stock
 *   price   → CJ cost × markup → BDT price (unless the admin locked the price) and the Bangladesh
 *             delivery options (Express / Standard / Economy) re-quoted in USD and BDT
 *   details → title, description, weights (cleaned of CJ references)
 * Works in time-boxed batches (CJ allows 1 request/second); returns a cursor to continue.
 * A product CJ no longer offers is hidden (not deleted) so order history stays intact.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { getCjInventory, getCjProductDetail, type CjCall } from "@/lib/cj/catalog";
import { computeBdtPrices, planDeliveryOptions } from "@/lib/cj/bd-delivery";
import { loadCjPricingSettings } from "@/lib/cj/import";
import { quoteBangladeshFreight } from "@/lib/cj/bd-freight";
import { CjApiError } from "@/lib/cj/client";
import { cjLog } from "@/lib/cj/log";
import { cleanCjDescription, cleanCjTitle, findCjTraces } from "@/lib/cj/sanitize";

export type CjSyncScope = "stock" | "price" | "details";
export type CjSyncDeps = { db: PrismaClient; call: CjCall; log?: typeof cjLog; now?: () => number };
export type CjSyncResult = { productId: string; name: string; ok: boolean; changes: string[]; error?: string };

const REMOVED_CODES = new Set([1602001, 1602002]);
const round2 = (value: number) => Math.round(value * 100) / 100;

/** BDT base price from the cheapest variant; each variant's adjustment keeps its own cost difference. */
export function computeCjPrices(variantCosts: Array<{ vid: string; cost: number }>, markupPercent: number, rate: number) {
  const prices = computeBdtPrices(variantCosts, markupPercent, rate);
  return {
    baseCost: prices.baseCost,
    baseCostBdt: prices.baseCostBdt,
    costsBdt: new Map([...prices.variants].map(([vid, price]) => [vid, price.costBdt])),
    basePrice: prices.basePriceBdt,
    basePriceUsd: prices.basePriceUsd,
    adjustments: new Map([...prices.variants].map(([vid, price]) => [vid, price.adjustmentBdt]))
  };
}

const linkSelect = {
  id: true, productId: true, cjPid: true, priceLocked: true, usStockTotal: true, cjProductCost: true, estShippingCost: true, warehouseCountry: true,
  product: { select: { id: true, name: true, price: true, status: true, description: true } },
  variants: { select: { id: true, cjVid: true, cjVariantSku: true, productVariantId: true, usStock: true, cjCost: true } }
} as const;

export async function syncCjProducts(deps: CjSyncDeps, options: { scope: CjSyncScope; productIds?: string[]; cursor?: string | null; timeBudgetMs?: number; actorId?: string | null }) {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? cjLog;
  const started = now();
  const budget = options.timeBudgetMs ?? 45_000;
  const settings = await loadCjPricingSettings(deps.db);
  const links = await deps.db.cjProductLink.findMany({
    where: { ...(options.productIds?.length ? { productId: { in: options.productIds } } : {}), ...(options.cursor ? { id: { gt: options.cursor } } : {}) },
    orderBy: { id: "asc" },
    take: 500,
    select: linkSelect
  });
  const results: CjSyncResult[] = [];
  let lastId: string | null = null;
  for (const link of links) {
    if (results.length && now() - started > budget) break;
    lastId = link.id;
    try {
      const changes = options.scope === "stock" ? await syncStock(deps, link) : options.scope === "price" ? await syncPrice(deps, link, settings) : await syncDetails(deps, link);
      results.push({ productId: link.productId, name: link.product.name, ok: true, changes });
    } catch (error) {
      const removed = error instanceof CjApiError && error.code !== null && REMOVED_CODES.has(error.code);
      const message = removed ? "No longer available on CJ — product hidden from customers." : error instanceof Error ? error.message : "Sync failed.";
      if (removed) {
        await deps.db.$transaction([
          deps.db.product.update({ where: { id: link.productId }, data: { status: "HIDDEN", hiddenFromStatus: link.product.status === "HIDDEN" ? undefined : link.product.status, hiddenAt: new Date(), hiddenReason: "Supplier product unavailable" } }),
          deps.db.cjProductLink.update({ where: { id: link.id }, data: { syncStatus: "REMOVED_ON_CJ", lastSyncError: message, lastSyncedAt: new Date() } })
        ]);
      } else {
        await deps.db.cjProductLink.update({ where: { id: link.id }, data: { syncStatus: "ERROR", lastSyncError: message.slice(0, 500) } });
      }
      results.push({ productId: link.productId, name: link.product.name, ok: false, changes: removed ? ["hidden"] : [], error: message });
    }
  }
  const done = !lastId || (lastId === links.at(-1)?.id && links.length < 500);
  const updated = results.filter((result) => result.ok && result.changes.length).length;
  const failed = results.filter((result) => !result.ok).length;
  if (results.length) {
    await log(options.scope === "stock" ? "INVENTORY_SYNC" : "PRODUCT_SYNC", failed ? "WARN" : "INFO",
      `${options.scope === "stock" ? "Stock" : options.scope === "price" ? "Price" : "Details"} sync: ${results.length} checked, ${updated} updated, ${failed} failed.`,
      { actorId: options.actorId, detail: { scope: options.scope, results: results.filter((result) => !result.ok || result.changes.length).slice(0, 50) } });
  }
  return { processed: results.length, updated, failed, results, nextCursor: done ? null : lastId, done };
}

type Link = Prisma.CjProductLinkGetPayload<{ select: typeof linkSelect }>;

async function syncStock(deps: CjSyncDeps, link: Link) {
  const inventory = await getCjInventory(deps.call, link.cjPid);
  const changes: string[] = [];
  let total = 0;
  await deps.db.$transaction(async (tx) => {
    for (const variant of link.variants) {
      const usStock = Math.min(inventory.byVariant.get(variant.cjVid)?.[link.warehouseCountry] ?? 0, 100_000);
      total += usStock;
      if (usStock !== variant.usStock) {
        changes.push(`${variant.cjVariantSku ?? "variant"}: ${variant.usStock} → ${usStock}`);
        await tx.cjVariantLink.update({ where: { id: variant.id }, data: { usStock } });
      }
      if (variant.productVariantId) await tx.productVariant.update({ where: { id: variant.productVariantId }, data: { stock: usStock } });
    }
    await tx.product.update({ where: { id: link.productId }, data: { stock: total } });
    await tx.cjProductLink.update({ where: { id: link.id }, data: { usStockTotal: total, syncStatus: total > 0 ? "OK" : "OUT_OF_STOCK", lastSyncError: null, lastSyncedAt: new Date(), warehouseInfo: inventory.warehouses as unknown as Prisma.InputJsonValue } });
  });
  if (total !== link.usStockTotal) changes.unshift(`${link.warehouseCountry} stock ${link.usStockTotal} → ${total}`);
  return changes;
}

async function syncPrice(deps: CjSyncDeps, link: Link, settings: Awaited<ReturnType<typeof loadCjPricingSettings>>) {
  const detail = await getCjProductDetail(deps.call, link.cjPid);
  const costByVid = new Map(detail.variants.map((variant) => [variant.vid, variant.price]));
  const linked = link.variants.filter((variant) => costByVid.has(variant.cjVid));
  if (!linked.length) throw new Error("None of the imported variants are offered by CJ any more.");
  const inventory = await getCjInventory(deps.call, link.cjPid);
  const freight = await quoteBangladeshFreight(deps.call, inventory, linked.map((variant) => variant.cjVid));
  const options = planDeliveryOptions(freight.options, settings.usdToBdtRate, { min: settings.processingDaysMin, max: settings.processingDaysMax });
  const prices = computeCjPrices(linked.map((variant) => ({ vid: variant.cjVid, cost: round2(costByVid.get(variant.cjVid)!) })), settings.markupPercent, settings.usdToBdtRate);
  const defaultOption = options.find((option) => option.isDefault) ?? null;
  const changes: string[] = [];
  const oldCost = Number(link.cjProductCost);
  const oldShipping = Number(link.estShippingCost);
  if (oldCost !== prices.baseCost) changes.push(`CJ cost $${oldCost.toFixed(2)} → $${prices.baseCost.toFixed(2)}`);
  if (defaultOption && oldShipping !== defaultOption.costUsd) changes.push(`delivery $${oldShipping.toFixed(2)} → $${defaultOption.costUsd.toFixed(2)}`);
  if (!options.length) changes.push("no delivery method to Bangladesh right now — product hidden");
  const oldPrice = Number(link.product.price);
  await deps.db.$transaction(async (tx) => {
    for (const variant of linked) {
      await tx.cjVariantLink.update({ where: { id: variant.id }, data: { cjCost: round2(costByVid.get(variant.cjVid)!), cjCostBdt: prices.costsBdt.get(variant.cjVid) ?? null } });
      if (!link.priceLocked && variant.productVariantId) await tx.productVariant.update({ where: { id: variant.productVariantId }, data: { priceAdjustment: prices.adjustments.get(variant.cjVid) ?? 0 } });
    }
    if (!link.priceLocked && oldPrice !== prices.basePrice) await tx.product.update({ where: { id: link.productId }, data: { price: prices.basePrice, vendorPrice: prices.basePrice, currency: "BDT" } });
    // Delivery options are always refreshed (fees are not part of the locked price).
    await tx.productShippingOption.deleteMany({ where: { productId: link.productId } });
    if (options.length) {
      await tx.productShippingOption.createMany({ data: options.map((option) => ({ productId: link.productId, tier: option.tier, methodName: option.methodName, costUsd: option.costUsd, costBdt: option.costBdt, processingDaysMin: option.processingDaysMin, processingDaysMax: option.processingDaysMax, deliveryDaysMin: option.deliveryDaysMin, deliveryDaysMax: option.deliveryDaysMax, isDefault: option.isDefault })) });
    } else if (link.product.status === "ACTIVE") {
      // Cannot be delivered to Bangladesh: hide (not delete) so customers cannot order it.
      await tx.product.update({ where: { id: link.productId }, data: { status: "HIDDEN", hiddenFromStatus: "ACTIVE", hiddenAt: new Date(), hiddenReason: "No delivery method to Bangladesh" } });
    }
    await tx.cjProductLink.update({
      where: { id: link.id },
      data: {
        cjProductCost: prices.baseCost,
        cjProductCostBdt: prices.baseCostBdt,
        ...(defaultOption ? { estShippingCost: defaultOption.costUsd, logisticName: defaultOption.methodName, deliveryDaysMin: defaultOption.deliveryDaysMin, deliveryDaysMax: defaultOption.deliveryDaysMax } : {}),
        ...(freight.sourceCountry ? { warehouseCountry: freight.sourceCountry } : {}),
        bdShippingAvailable: options.length > 0,
        ...(link.priceLocked ? {} : { markupPercentUsed: settings.markupPercent, sellingPriceUsd: prices.basePriceUsd, exchangeRateUsed: settings.usdToBdtRate }),
        syncStatus: options.length ? "OK" : "CHANGED", lastSyncError: options.length ? null : "No delivery method to Bangladesh.", lastSyncedAt: new Date()
      }
    });
  });
  if (!link.priceLocked && oldPrice !== prices.basePrice) changes.push(`price ৳${oldPrice} → ৳${prices.basePrice} ($${prices.basePriceUsd.toFixed(2)})`);
  if (link.priceLocked && changes.length) changes.push("price locked by admin (not changed)");
  return changes;
}

async function syncDetails(deps: CjSyncDeps, link: Link) {
  const detail = await getCjProductDetail(deps.call, link.cjPid);
  const title = cleanCjTitle(detail.name);
  const description = cleanCjDescription(detail.description, title || link.product.name);
  const ids = [detail.pid, detail.sku, ...detail.variants.flatMap((variant) => [variant.vid, variant.sku])];
  if (title.length < 3 || findCjTraces(`${title}\n${description}`, ids).length) throw new Error("Cleaned CJ content is not safe to publish; product details left unchanged.");
  const changes: string[] = [];
  if (title !== link.product.name) changes.push(`title updated`);
  if (description !== link.product.description) changes.push("description updated");
  const offered = new Set(detail.variants.map((variant) => variant.vid));
  const gone = link.variants.filter((variant) => !offered.has(variant.cjVid));
  await deps.db.$transaction(async (tx) => {
    await tx.product.update({ where: { id: link.productId }, data: { name: title, description, ...(detail.packingWeightGrams ?? detail.productWeightGrams ? { shippingWeight: detail.packingWeightGrams ?? detail.productWeightGrams!, weightUnit: "g" } : {}) } });
    for (const variant of gone) {
      await tx.cjVariantLink.update({ where: { id: variant.id }, data: { usStock: 0 } });
      if (variant.productVariantId) await tx.productVariant.update({ where: { id: variant.productVariantId }, data: { stock: 0 } });
    }
    await tx.cjProductLink.update({ where: { id: link.id }, data: { cjCategoryId: detail.categoryId, cjCategoryName: detail.categoryName, productWeightGrams: detail.productWeightGrams === null ? null : Math.round(detail.productWeightGrams), packingWeightGrams: detail.packingWeightGrams === null ? null : Math.round(detail.packingWeightGrams), syncStatus: "OK", lastSyncError: null, lastSyncedAt: new Date() } });
  });
  if (gone.length) changes.push(`${gone.length} variant(s) discontinued on CJ → stock 0`);
  return changes;
}

/** Admin price edit (BDT): fixed price (locks it against sync) or back to the markup formula. */
export async function setCjProductPrice(db: PrismaClient, productId: string, input: { price: number } | { reset: true }) {
  const link = await db.cjProductLink.findUnique({ where: { productId }, select: { id: true, variants: { select: { cjVid: true, cjCost: true, productVariantId: true } } } });
  if (!link) throw new Error("Not a CJ product.");
  const settings = await loadCjPricingSettings(db);
  if ("price" in input) {
    if (!(input.price > 0) || !Number.isInteger(input.price)) throw new Error("Enter a price above ৳0 in whole Taka.");
    await db.$transaction([
      db.product.update({ where: { id: productId }, data: { price: input.price, vendorPrice: input.price, currency: "BDT" } }),
      db.cjProductLink.update({ where: { id: link.id }, data: { priceLocked: true, sellingPriceUsd: Math.round((input.price / settings.usdToBdtRate) * 100) / 100, exchangeRateUsed: settings.usdToBdtRate } })
    ]);
    return { price: input.price, locked: true };
  }
  const prices = computeCjPrices(link.variants.map((variant) => ({ vid: variant.cjVid, cost: Number(variant.cjCost) })), settings.markupPercent, settings.usdToBdtRate);
  await db.$transaction(async (tx) => {
    await tx.product.update({ where: { id: productId }, data: { price: prices.basePrice, vendorPrice: prices.basePrice, currency: "BDT" } });
    for (const variant of link.variants) if (variant.productVariantId) await tx.productVariant.update({ where: { id: variant.productVariantId }, data: { priceAdjustment: prices.adjustments.get(variant.cjVid) ?? 0 } });
    await tx.cjProductLink.update({ where: { id: link.id }, data: { priceLocked: false, markupPercentUsed: settings.markupPercent, sellingPriceUsd: prices.basePriceUsd, exchangeRateUsed: settings.usdToBdtRate } });
  });
  return { price: prices.basePrice, locked: false };
}
