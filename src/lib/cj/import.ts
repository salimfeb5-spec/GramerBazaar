/**
 * CJ product import (admin-only). Creates a normal GramerBazaar product owned by the
 * "GramerBazaar Official Store" vendor. Customers see only GramerBazaar data:
 *   - title/description cleaned of CJ, supplier and contact references
 *   - images downloaded and served from /api/products/:id/media/:mediaId (never CJ URLs)
 *   - a GramerBazaar SKU (allocate_product_sku), brand "GramerBazaar", Free Shipping
 * CJ ids, costs, warehouses and freight live only in CjProductLink / CjVariantLink.
 */
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { estimateCjFreight, getCjInventory, getCjProductDetail, type CjCall, type CjInventory } from "@/lib/cj/catalog";
import { CjApiError } from "@/lib/cj/client";
import { downloadCjImage, type StoredImage } from "@/lib/cj/images";
import { cjLog } from "@/lib/cj/log";
import { storeForCjImport } from "@/lib/cj/official-store";
import { buildImportPlan, suggestCategory, type ImportPlan } from "@/lib/cj/product-mapper";
import { findCjTraces } from "@/lib/cj/sanitize";
import { variantLabel } from "@/lib/product-variants";

export type CjImportDeps = { db: PrismaClient; call: CjCall; fetchImage?: typeof fetch; log?: typeof cjLog };

export type CjImportErrorCode = "ALREADY_IMPORTED" | "DUPLICATE_SKU" | "DUPLICATE_VARIANT" | "NOT_ELIGIBLE" | "NOT_FOUND" | "IMAGES_FAILED" | "CJ_TRACE" | "NO_CATEGORY";

export class CjImportError extends Error {
  constructor(readonly code: CjImportErrorCode, message: string, readonly productId: string | null = null) {
    super(message);
    this.name = "CjImportError";
  }
}

const PRODUCT_NOT_FOUND_CODES = new Set([1602001, 1602002]);
const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "product";

async function loadSettings(db: PrismaClient) {
  const row = await db.cjConnection.findUnique({ where: { id: "default" }, select: { markupPercent: true, allowNonUsWarehouses: true } });
  return { markupPercent: row ? Number(row.markupPercent) : 40, allowNonUsWarehouses: row?.allowNonUsWarehouses ?? false };
}

function bestFreightVid(inventory: CjInventory, variantIds: string[], allowNonUs: boolean) {
  let best: { vid: string; stock: number; country: string } | null = null;
  for (const vid of variantIds) {
    const counts = inventory.byVariant.get(vid) ?? {};
    const us = counts.US ?? 0;
    if (us > (best?.stock ?? 0)) best = { vid, stock: us, country: "US" };
  }
  if (!best && allowNonUs) {
    for (const vid of variantIds) for (const [country, stock] of Object.entries(inventory.byVariant.get(vid) ?? {})) if (stock > (best?.stock ?? 0)) best = { vid, stock, country };
  }
  return best;
}

/** Everything the admin preview shows, and what import uses. No database writes. */
export async function planCjImport(deps: CjImportDeps, pid: string) {
  const settings = await loadSettings(deps.db);
  let detail;
  try {
    detail = await getCjProductDetail(deps.call, pid);
  } catch (error) {
    if (error instanceof CjApiError && error.code !== null && PRODUCT_NOT_FOUND_CODES.has(error.code)) throw new CjImportError("NOT_FOUND", "This product is no longer available on CJ.");
    throw error;
  }
  const inventory = await getCjInventory(deps.call, pid);
  const source = bestFreightVid(inventory, detail.variants.map((variant) => variant.vid), settings.allowNonUsWarehouses);
  const freight = source ? await estimateCjFreight(deps.call, source.vid, source.country, "US") : { options: [], chosen: null };
  const plan = buildImportPlan(detail, inventory, freight.chosen, settings);
  const existing = await deps.db.cjProductLink.findUnique({ where: { cjPid: detail.pid }, select: { productId: true } });
  return { detail, inventory, freight, plan, settings, alreadyImportedProductId: existing?.productId ?? null };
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

    const { detail, plan, alreadyImportedProductId } = await planCjImport(deps, pid);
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

    // Sub-Admin import → that Sub-Admin's store; Master Admin (or no store) → GramerBazaar Official Store.
    const vendor = await storeForCjImport(deps.db, input.actorId);
    const created = await createProduct(deps.db, { plan, detail, images: images.stored, categoryId, vendorId: vendor.id, vendorName: vendor.name, draft: Boolean(input.draft), actorId: input.actorId ?? null });
    await log("IMPORT", "INFO", `Imported "${plan.title}" (${plan.variants.length} variant${plan.variants.length === 1 ? "" : "s"}, ${plan.usStockTotal} in USA stock, $${plan.basePrice.toFixed(2)}).`, {
      ref: created.productId,
      actorId: input.actorId,
      detail: { cjPid: detail.pid, images: images.stored.length, imageFailures: images.failures.length, skippedVariants: plan.skippedVariants, price: plan.basePrice, cjCost: plan.baseCost, shipping: plan.shippingCost }
    });
    return { ...created, name: plan.title, price: plan.basePrice, variants: plan.variants.length, usStock: plan.usStockTotal, imageFailures: images.failures.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Import failed.";
    await log("IMPORT", error instanceof CjImportError && error.code === "ALREADY_IMPORTED" ? "WARN" : "ERROR", `Import failed for CJ product ${pid}: ${message}`, { ref: pid, actorId: input.actorId, detail: error instanceof CjImportError ? { code: error.code } : error instanceof CjApiError ? { code: error.code, requestId: error.requestId } : undefined });
    throw error;
  }
}

async function createProduct(db: PrismaClient, args: { plan: ImportPlan; detail: Awaited<ReturnType<typeof getCjProductDetail>>; images: StoredImage[]; categoryId: string; vendorId: string; vendorName: string; draft: boolean; actorId: string | null }) {
  const { plan, detail } = args;
  const productId = randomUUID();
  const media = args.images.map((image, position) => ({ id: randomUUID(), image, position }));
  const imageUrls = media.map((item) => `/api/products/${productId}/media/${item.id}`);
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
          currency: "USD",
          image: imageUrls[0],
          images: imageUrls,
          stock: plan.usStockTotal,
          sku,
          brand: "GramerBazaar",
          categoryId: args.categoryId,
          vendorId: args.vendorId,
          shippingIncluded: true,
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
      await tx.cjProductLink.create({
        data: {
          productId,
          cjPid: detail.pid,
          cjProductSku: detail.sku || null,
          warehouseCountry: plan.warehouseCountry,
          warehouseInfo: plan.warehouses as unknown as Prisma.InputJsonValue,
          cjProductCost: plan.baseCost,
          estShippingCost: plan.shippingCost,
          logisticName: plan.logisticName,
          deliveryDaysMin: plan.deliveryDaysMin,
          deliveryDaysMax: plan.deliveryDaysMax,
          markupPercentUsed: plan.markupPercent,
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
