/**
 * CJ product import (admin-only). Creates a normal GramerBazaar product owned by the
 * "GramerBazaar Official Store" vendor. Customers see only GramerBazaar data:
 *   - title/description cleaned of CJ, supplier and contact references
 *   - images downloaded and served from /api/products/:id/media/:mediaId (never CJ URLs)
 *   - the first product video cached/streamed via /api/products/:id/media/:mediaId (never a CJ URL)
 *   - a GramerBazaar SKU (allocate_product_sku), brand "GramerBazaar"
 *   - price in BDT (USD kept on CjProductLink) and Bangladesh delivery options (Express / Standard /
 *     Economy) in ProductShippingOption with fees in USD and BDT
 * CJ ids, costs, warehouses, carrier names and the source video URL live only in admin-only tables.
 */
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { getCjInventory, getCjProductDetail, getCjProductVideos, type CjCall, type CjVideo } from "@/lib/cj/catalog";
import { DEFAULT_USD_TO_BDT, importPreferenceScore } from "@/lib/cj/bd-delivery";
import { quoteBangladeshFreight } from "@/lib/cj/bd-freight";
import { CjApiError } from "@/lib/cj/client";
import { downloadCjImage, downloadCjVideo, type StoredImage, type StoredVideo } from "@/lib/cj/images";
import { cjLog } from "@/lib/cj/log";
import { storeForCjImport } from "@/lib/cj/official-store";
import { buildImportPlan, suggestCategory, type ImportPlan } from "@/lib/cj/product-mapper";
import { findCjTraces } from "@/lib/cj/sanitize";
import { variantLabel } from "@/lib/product-variants";

export type CjImportDeps = { db: PrismaClient; call: CjCall; fetchImage?: typeof fetch; fetchVideo?: typeof fetch; log?: typeof cjLog };

export type CjImportErrorCode = "ALREADY_IMPORTED" | "DUPLICATE_SKU" | "DUPLICATE_VARIANT" | "NOT_ELIGIBLE" | "NOT_FOUND" | "IMAGES_FAILED" | "CJ_TRACE" | "NO_CATEGORY";

export class CjImportError extends Error {
  constructor(readonly code: CjImportErrorCode, message: string, readonly productId: string | null = null) {
    super(message);
    this.name = "CjImportError";
  }
}

const PRODUCT_NOT_FOUND_CODES = new Set([1602001, 1602002]);
const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "product";

export async function loadCjPricingSettings(db: PrismaClient) {
  const row = await db.cjConnection.findUnique({ where: { id: "default" }, select: { markupPercent: true, usdToBdtRate: true, processingDaysMin: true, processingDaysMax: true } });
  return {
    markupPercent: row ? Number(row.markupPercent) : 40,
    usdToBdtRate: row ? Number(row.usdToBdtRate) : DEFAULT_USD_TO_BDT,
    processingDaysMin: row?.processingDaysMin ?? 1,
    processingDaysMax: row?.processingDaysMax ?? 3
  };
}

/** Everything the admin preview shows, and what import uses. No database writes. */
export async function planCjImport(deps: CjImportDeps, pid: string) {
  const settings = await loadCjPricingSettings(deps.db);
  let detail;
  try {
    detail = await getCjProductDetail(deps.call, pid);
  } catch (error) {
    if (error instanceof CjApiError && error.code !== null && PRODUCT_NOT_FOUND_CODES.has(error.code)) throw new CjImportError("NOT_FOUND", "This product is no longer available on CJ.");
    throw error;
  }
  const inventory = await getCjInventory(deps.call, pid);
  const freight = await quoteBangladeshFreight(deps.call, inventory, detail.variants.map((variant) => variant.vid));
  // Videos are optional: a failed lookup never blocks an import.
  const videos: CjVideo[] = await getCjProductVideos(deps.call, detail.pid).catch(() => []);
  const plan = buildImportPlan(detail, inventory, freight.options, freight.sourceCountry, settings);
  const existing = await deps.db.cjProductLink.findUnique({ where: { cjPid: detail.pid }, select: { productId: true } });
  const preferenceScore = plan.ok ? importPreferenceScore({ hasVideo: videos.length > 0, options: plan.shippingOptions }) : 0;
  return { detail, inventory, freight, videos, plan, settings, preferenceScore, alreadyImportedProductId: existing?.productId ?? null };
}

async function downloadImages(urls: string[], fetchImpl: typeof fetch | undefined) {
  const stored: StoredImage[] = [];
  const failures: string[] = [];
  for (let index = 0; index < urls.length; index += 3) {
    const batch = await Promise.allSettled(urls.slice(index, index + 3).map((url) => downloadCjImage(url, fetchImpl)));
    batch.forEach((result) => (result.status === "fulfilled" ? stored.push(result.value) : failures.push(result.reason instanceof Error ? result.reason.message : "download failed")));
  }
  return { stored, failures };
}

export type CjImportInput = { pid: string; categoryId?: string | null; draft?: boolean; actorId?: string | null };

export async function importCjProduct(deps: CjImportDeps, input: CjImportInput) {
  const log = deps.log ?? cjLog;
  const pid = input.pid.trim();
  try {
    const already = await deps.db.cjProductLink.findUnique({ where: { cjPid: pid }, select: { productId: true } });
    if (already) throw new CjImportError("ALREADY_IMPORTED", "This CJ product is already imported.", already.productId);

    const { detail, plan, videos, alreadyImportedProductId } = await planCjImport(deps, pid);
    if (alreadyImportedProductId) throw new CjImportError("ALREADY_IMPORTED", "This CJ product is already imported.", alreadyImportedProductId);
    if (!plan.ok) throw new CjImportError("NOT_ELIGIBLE", plan.reason);

    // Duplicate safety: CJ product SKU, variant ids and variant SKUs must all be new.
    const variantSkus = plan.variants.map((variant) => variant.cjSku).filter((sku): sku is string => Boolean(sku));
    const [skuClash, vidClash, variantSkuClash] = await Promise.all([
      detail.sku ? deps.db.cjProductLink.findUnique({ where: { cjProductSku: detail.sku }, select: { productId: true } }) : null,
      deps.db.cjVariantLink.findFirst({ where: { cjVid: { in: plan.variants.map((variant) => variant.vid) } }, select: { cjVid: true, productLink: { select: { productId: true } } } }),
      variantSkus.length ? deps.db.cjVariantLink.findFirst({ where: { cjVariantSku: { in: variantSkus } }, select: { cjVariantSku: true, productLink: { select: { productId: true } } } }) : null
    ]);
    if (skuClash) throw new CjImportError("DUPLICATE_SKU", `CJ SKU ${detail.sku} is already imported.`, skuClash.productId);
    if (vidClash) throw new CjImportError("DUPLICATE_VARIANT", "A variant of this product is already linked to another imported product.", vidClash.productLink.productId);
    if (variantSkuClash) throw new CjImportError("DUPLICATE_SKU", `CJ variant SKU ${variantSkuClash.cjVariantSku} is already imported.`, variantSkuClash.productLink.productId);

    // Customer-facing content must carry no CJ traces (ids, names, links, supplier info).
    const ids = [detail.pid, detail.sku, ...plan.variants.flatMap((variant) => [variant.vid, variant.cjSku ?? ""])];
    const traces = findCjTraces(`${plan.title}\n${plan.descriptionHtml}\n${plan.variants.map((variant) => Object.values(variant.attributes).join(" ")).join(" ")}`, ids);
    if (traces.length) throw new CjImportError("CJ_TRACE", `Cleaned content still contains supplier references (${traces.join(", ")}). Edit on CJ or import manually.`);

    const categories = await deps.db.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });
    const categoryId = input.categoryId && categories.some((category) => category.id === input.categoryId)
      ? input.categoryId
      : suggestCategory(detail.categoryName, categories) ?? categories.find((category) => /other|misc|general/i.test(category.name))?.id ?? categories[0]?.id;
    if (!categoryId) throw new CjImportError("NO_CATEGORY", "Create at least one product category first.");

    const images = await downloadImages(plan.images, deps.fetchImage);
    if (!images.stored.length) throw new CjImportError("IMAGES_FAILED", `No product image could be downloaded (${images.failures[0] ?? "unknown error"}).`);

    // First available video: cached when small enough, otherwise streamed through GramerBazaar.
    const video = videos[0] ? await prepareVideo(videos[0].url, deps.fetchVideo, log, pid) : null;

    // Sub-Admin import → that Sub-Admin's store; Master Admin (or no store) → GramerBazaar Official Store.
    const vendor = await storeForCjImport(deps.db, input.actorId);
    const created = await createProduct(deps.db, { plan, detail, images: images.stored, video, categoryId, vendorId: vendor.id, vendorName: vendor.name, draft: Boolean(input.draft), actorId: input.actorId ?? null });
    await log("IMPORT", "INFO", `Imported "${plan.title}" (${plan.variants.length} variant${plan.variants.length === 1 ? "" : "s"}, ${plan.usStockTotal} in ${plan.warehouseCountry} stock, ৳${plan.basePrice} / $${plan.basePriceUsd.toFixed(2)}, ${plan.shippingOptions.length} delivery option(s), ${video ? "video" : "no video"}).`, {
      ref: created.productId,
      actorId: input.actorId,
      detail: { cjPid: detail.pid, images: images.stored.length, imageFailures: images.failures.length, video: Boolean(video), videoCached: Boolean(video?.stored.data), skippedVariants: plan.skippedVariants, priceBdt: plan.basePrice, priceUsd: plan.basePriceUsd, rate: plan.exchangeRate, cjCost: plan.baseCost, cjCostBdt: plan.baseCostBdt, delivery: plan.shippingOptions.map((option) => ({ tier: option.tier, method: option.methodName, usd: option.costUsd, bdt: option.costBdt, days: `${option.deliveryDaysMin}-${option.deliveryDaysMax}` })) }
    });
    return { ...created, name: plan.title, price: plan.basePrice, priceUsd: plan.basePriceUsd, variants: plan.variants.length, usStock: plan.usStockTotal, imageFailures: images.failures.length, video: Boolean(video), deliveryOptions: plan.shippingOptions.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Import failed.";
    await log("IMPORT", error instanceof CjImportError && error.code === "ALREADY_IMPORTED" ? "WARN" : "ERROR", `Import failed for CJ product ${pid}: ${message}`, { ref: pid, actorId: input.actorId, detail: error instanceof CjImportError ? { code: error.code } : error instanceof CjApiError ? { code: error.code, requestId: error.requestId } : undefined });
    throw error;
  }
}

type PreparedVideo = { sourceUrl: string; stored: StoredVideo };

async function prepareVideo(url: string, fetchImpl: typeof fetch | undefined, log: typeof cjLog, pid: string): Promise<PreparedVideo | null> {
  try {
    return { sourceUrl: url, stored: await downloadCjVideo(url, undefined, fetchImpl) };
  } catch (error) {
    // A broken video never blocks an import; the product is imported with images only.
    await log("IMPORT", "WARN", `Video for CJ product ${pid} skipped: ${error instanceof Error ? error.message : "download failed"}.`, { ref: pid });
    return null;
  }
}

async function createProduct(db: PrismaClient, args: { plan: ImportPlan; detail: Awaited<ReturnType<typeof getCjProductDetail>>; images: StoredImage[]; video: PreparedVideo | null; categoryId: string; vendorId: string; vendorName: string; draft: boolean; actorId: string | null }) {
  const { plan, detail } = args;
  const productId = randomUUID();
  const media = args.images.map((image, position) => ({ id: randomUUID(), image, position }));
  const imageUrls = media.map((item) => `/api/products/${productId}/media/${item.id}`);
  const videoMediaId = args.video ? randomUUID() : null;
  try {
    return await db.$transaction(async (tx) => {
      const allocated = await tx.$queryRaw<{ sku: string }[]>`SELECT allocate_product_sku(${args.vendorName}) AS sku`;
      const sku = allocated[0]?.sku;
      if (!sku) throw new Error("Product SKU allocation returned no SKU.");
      const product = await tx.product.create({
        data: {
          id: productId,
          name: plan.title,
          slug: `${slugify(plan.title)}-${randomUUID().slice(0, 8)}`,
          description: plan.descriptionHtml,
          price: plan.basePrice,
          vendorPrice: plan.basePrice,
          currency: "BDT",
          image: imageUrls[0],
          images: imageUrls,
          video: videoMediaId ? `/api/products/${productId}/media/${videoMediaId}` : null,
          stock: plan.usStockTotal,
          sku,
          brand: "GramerBazaar",
          categoryId: args.categoryId,
          vendorId: args.vendorId,
          // Delivery is charged per chosen option (ProductShippingOption), not included in the price.
          shippingIncluded: false,
          shippingWeight: plan.shippingWeightGrams ?? undefined,
          weightUnit: "g",
          shippingLength: plan.dimensionsCm?.length,
          shippingWidth: plan.dimensionsCm?.width,
          shippingHeight: plan.dimensionsCm?.height,
          lengthUnit: "cm", widthUnit: "cm", heightUnit: "cm",
          variants: plan.singleVariant ? [] : plan.variants.map((variant) => variantLabel(variant.attributes)),
          isActive: true,
          isApproved: true,
          approvalStatus: "APPROVED",
          status: args.draft ? "DRAFT" : "ACTIVE",
          reviewedAt: new Date(),
          adminModifiedById: args.actorId,
          adminModifiedAt: args.actorId ? new Date() : undefined
        },
        select: { id: true, slug: true, sku: true }
      });
      const variantIds = plan.variants.map(() => randomUUID());
      if (!plan.singleVariant) {
        await tx.productVariant.createMany({
          data: plan.variants.map((variant, index) => ({
            id: variantIds[index],
            productId,
            size: variant.attributes.Size ?? "",
            color: variant.attributes.Color ?? "",
            attributes: variant.attributes,
            sku: `${sku}-${index + 1}`,
            priceAdjustment: variant.priceAdjustment,
            stock: variant.usStock
          }))
        });
      }
      await tx.productMedia.createMany({
        data: media.map((item) => ({ id: item.id, productId, type: "IMAGE" as const, contentType: item.image.contentType, data: item.image.data, position: item.position })) satisfies Prisma.ProductMediaCreateManyInput[]
      });
      if (args.video && videoMediaId) {
        // Cached bytes when small enough; otherwise the media route streams the source URL (admin-only column).
        await tx.productMedia.create({ data: { id: videoMediaId, productId, type: "VIDEO", contentType: "video/mp4", data: args.video.stored.data ?? undefined, url: args.video.stored.data ? null : args.video.sourceUrl, position: 0, fileName: "product-video.mp4" } });
      }
      await tx.productShippingOption.createMany({
        data: plan.shippingOptions.map((option) => ({
          productId, tier: option.tier, methodName: option.methodName, costUsd: option.costUsd, costBdt: option.costBdt,
          processingDaysMin: option.processingDaysMin, processingDaysMax: option.processingDaysMax,
          deliveryDaysMin: option.deliveryDaysMin, deliveryDaysMax: option.deliveryDaysMax, isDefault: option.isDefault
        }))
      });
      await tx.cjProductLink.create({
        data: {
          productId,
          cjPid: detail.pid,
          cjProductSku: detail.sku || null,
          warehouseCountry: plan.warehouseCountry,
          warehouseInfo: plan.warehouses as unknown as Prisma.InputJsonValue,
          cjProductCost: plan.baseCost,
          cjProductCostBdt: plan.baseCostBdt,
          estShippingCost: plan.shippingCost,
          logisticName: plan.logisticName,
          deliveryDaysMin: plan.deliveryDaysMin,
          deliveryDaysMax: plan.deliveryDaysMax,
          markupPercentUsed: plan.markupPercent,
          sellingPriceUsd: plan.basePriceUsd,
          exchangeRateUsed: plan.exchangeRate,
          videoUrl: args.video?.sourceUrl ?? null,
          bdShippingAvailable: plan.shippingOptions.length > 0,
          cjCategoryId: detail.categoryId,
          cjCategoryName: detail.categoryName,
          productWeightGrams: plan.productWeightGrams === null ? null : Math.round(plan.productWeightGrams),
          packingWeightGrams: plan.packingWeightGrams === null ? null : Math.round(plan.packingWeightGrams),
          usStockTotal: plan.usStockTotal,
          lastSyncedAt: new Date(),
          importedById: args.actorId,
          variants: {
            create: plan.variants.map((variant, index) => ({
              productVariantId: plan.singleVariant ? null : variantIds[index],
              cjVid: variant.vid,
              cjVariantSku: variant.cjSku,
              variantKey: variant.key || null,
              cjCost: variant.cjCost,
              cjCostBdt: variant.cjCostBdt,
              usStock: variant.usStock,
              weightGrams: variant.weightGrams === null ? null : Math.round(variant.weightGrams),
              lengthMm: variant.lengthMm === null ? null : Math.round(variant.lengthMm),
              widthMm: variant.widthMm === null ? null : Math.round(variant.widthMm),
              heightMm: variant.heightMm === null ? null : Math.round(variant.heightMm)
            }))
          }
        }
      });
      return { productId: product.id, slug: product.slug, sku: product.sku };
    }, { timeout: 30_000 });
  } catch (error) {
    // A concurrent import of the same product/variant loses the unique-constraint race.
    if ((error as { code?: unknown })?.code === "P2002") {
      const existing = await db.cjProductLink.findUnique({ where: { cjPid: detail.pid }, select: { productId: true } });
      throw new CjImportError(existing ? "ALREADY_IMPORTED" : "DUPLICATE_VARIANT", existing ? "This CJ product was just imported." : "A variant of this product is already imported.", existing?.productId ?? null);
    }
    throw error;
  }
}
