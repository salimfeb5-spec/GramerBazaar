/**
 * Dropshipping.com.bd → GramerBazaar product import. Separate from the other supplier integrations: own link tables,
 * identifiers (product_code) and rules.
 *
 *   1. One availability call for the selected codes (fresh price, stock and status).
 *   2. Duplicate check on DropshippingBdProductLink.productCode (unique).
 *   3. Images downloaded and stored as WebP; supplier names, links and phone numbers removed from text.
 *   4. Product in the chosen store. Master Admin → published (ACTIVE / APPROVED);
 *      Sub-Admin → DRAFT waiting for approval (PENDING), like every Sub-Admin product.
 *   5. Variants (e.g. Color: Black) → ProductVariant rows; the supplier has no per-variant price or stock.
 */
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { MISC_CATEGORY, matchDsbdCategory } from "@/lib/dropshipping-bd/categories";
import type { DsbdAvailability, DsbdProduct } from "@/lib/dropshipping-bd/catalog";
import { downloadSupplierImage, type StoredImage } from "@/lib/dropshipping-bd/images";
import { dsbdDefaultPrice, dsbdMinimumPrice, dsbdPriceProblem } from "@/lib/dropshipping-bd/pricing";
import { cleanDsbdDescription, cleanDsbdTitle } from "@/lib/dropshipping-bd/sanitize";
import { variantLabel } from "@/lib/product-variants";

export const DSBD_MAX_IMAGES = 8;
const MAX_VARIANTS = 50;
export const DSBD_SUPPLIER_NAME = "Dropshipping.com.bd";

/** Shipping weight for courier rates: DROPSHIPPING_BD_DEFAULT_WEIGHT_GRAMS, default 500 g. */
export function dsbdShippingWeightGrams(env: Record<string, string | undefined> = process.env) {
  const value = Number(env.DROPSHIPPING_BD_DEFAULT_WEIGHT_GRAMS);
  return Number.isFinite(value) && value > 0 && value <= 50_000 ? Math.round(value) : 500;
}

export class DsbdImportError extends Error {
  constructor(readonly code: "DUPLICATE" | "NOT_IMPORTABLE" | "NO_STORE" | "NO_IMAGES" | "PRICE" | "NOT_FOUND", message: string) {
    super(message);
    this.name = "DsbdImportError";
  }
}

const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9ঀ-৿]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "product";

/** Cached catalog row (DropshippingBdCatalogItem) → product shape. */
export function catalogRowToProduct(row: { productCode: number; supplierProductId: number | null; name: string; category: string | null; thumbnail: string | null; images: unknown; variants: unknown; details: string | null; cost: number; suggestedPrice: number | null; available: boolean; inStock: boolean; videoUrl: string | null; imageVersion: string | null; supplierUpdatedAt: Date | null }): DsbdProduct {
  return {
    productCode: row.productCode, supplierProductId: row.supplierProductId, name: row.name, category: row.category, slug: null,
    thumbnail: row.thumbnail, images: Array.isArray(row.images) ? row.images.filter((url): url is string => typeof url === "string") : [],
    cost: row.cost, suggestedPrice: row.suggestedPrice, details: row.details ?? "", available: row.available, inStock: row.inStock,
    videoUrl: row.videoUrl, variants: Array.isArray(row.variants) ? (row.variants as DsbdProduct["variants"]) : [],
    supplierUpdatedAt: row.supplierUpdatedAt, imageVersion: row.imageVersion
  };
}

/** Reasons a product cannot be imported (empty = importable). Uses the fresh availability when given. */
export function dsbdImportProblems(product: DsbdProduct, fresh?: DsbdAvailability | null) {
  const problems: string[] = [];
  const available = fresh ? fresh.available && fresh.status !== "unpublished" : product.available;
  const inStock = fresh ? fresh.inStock : product.inStock;
  const cost = fresh?.cost || product.cost;
  if (!available) problems.push("not available from the supplier");
  if (!inStock) problems.push("out of stock");
  if (!(cost > 0)) problems.push("no valid price");
  if (!product.images.length) problems.push("no images");
  return problems;
}

/**
 * Store for an import: the store chosen for this import → the default store in settings.
 * The store must exist and be approved. Never the store of another integration by accident.
 */
export async function resolveDsbdStore(db: PrismaClient, vendorId?: string | null) {
  const id = vendorId || (await db.dropshippingBdSettings.findUnique({ where: { id: "default" }, select: { defaultVendorId: true } }))?.defaultVendorId;
  if (!id) throw new DsbdImportError("NO_STORE", "Choose the store that will sell this product.");
  const store = await db.vendor.findUnique({ where: { id }, select: { id: true, name: true, isApproved: true } });
  if (!store) throw new DsbdImportError("NO_STORE", "The selected store no longer exists.");
  if (!store.isApproved) throw new DsbdImportError("NO_STORE", `Store "${store.name}" is not approved, so its products would not be shown.`);
  return { id: store.id, name: store.name };
}

/** Category: the admin's choice, exact/keyword match on the supplier category and title, else Miscellaneous. */
export async function chooseDsbdCategory(db: PrismaClient, product: DsbdProduct, categoryId?: string | null) {
  const categories = await db.category.findMany({ select: { id: true, name: true, slug: true } });
  if (categoryId && categories.some((category) => category.id === categoryId)) return categoryId;
  const matched = matchDsbdCategory([product.category, product.name], categories);
  if (matched) return matched;
  const misc = categories.find((category) => category.slug === MISC_CATEGORY.slug || category.name.toLowerCase() === "miscellaneous");
  if (misc) return misc.id;
  const created = await db.category.upsert({ where: { slug: MISC_CATEGORY.slug }, create: { ...MISC_CATEGORY }, update: {}, select: { id: true } });
  return created.id;
}

export type DsbdImportInput = {
  product: DsbdProduct;
  fresh?: DsbdAvailability | null;
  vendorId?: string | null;
  categoryId?: string | null;
  /** Admin-entered selling price (whole Taka). Locks the price against sync. */
  price?: number | null;
  markupPercent: number;
  inStockQuantity: number;
  actor: { id: string; master: boolean };
};

export async function importDsbdProduct(deps: { db: PrismaClient; fetchImage?: typeof fetch }, input: DsbdImportInput) {
  const { db } = deps;
  const product = input.product;
  const existing = await db.dropshippingBdProductLink.findUnique({ where: { productCode: product.productCode }, select: { productId: true, product: { select: { name: true } } } });
  if (existing) throw new DsbdImportError("DUPLICATE", `Already imported as “${existing.product.name}”.`);
  const problems = dsbdImportProblems(product, input.fresh);
  if (problems.length) throw new DsbdImportError("NOT_IMPORTABLE", `Not importable: ${problems.join(", ")}.`);

  const cost = input.fresh?.cost || product.cost;
  const suggested = input.fresh?.suggestedPrice ?? product.suggestedPrice;
  const priceLocked = input.price !== null && input.price !== undefined;
  const price = priceLocked ? Number(input.price) : dsbdDefaultPrice(cost, suggested, input.markupPercent);
  const priceProblem = dsbdPriceProblem(price, cost);
  if (priceProblem) throw new DsbdImportError("PRICE", priceProblem);

  const vendor = await resolveDsbdStore(db, input.vendorId);
  const categoryId = await chooseDsbdCategory(db, product, input.categoryId);

  const downloads = await Promise.allSettled(product.images.slice(0, DSBD_MAX_IMAGES).map((url) => downloadSupplierImage(url, deps.fetchImage)));
  const images: StoredImage[] = downloads.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  if (!images.length) {
    const failure = downloads.find((result) => result.status === "rejected") as PromiseRejectedResult | undefined;
    throw new DsbdImportError("NO_IMAGES", `None of the product images could be downloaded (${failure?.reason instanceof Error ? failure.reason.message : "no image URLs"}).`);
  }

  const variants = product.variants.slice(0, MAX_VARIANTS);
  const inStock = input.fresh ? input.fresh.inStock : product.inStock;
  const quantity = inStock ? Math.max(1, Math.min(10_000, Math.round(input.inStockQuantity))) : 0;
  const title = cleanDsbdTitle(product.name) || `Product ${product.productCode}`;
  const productId = randomUUID();
  const media = images.map((image, position) => ({ id: randomUUID(), image, position }));
  const imageUrls = media.map((item) => `/api/products/${productId}/media/${item.id}`);
  const variantIds = variants.map(() => randomUUID());
  const attributes = variants.map((variant) => ({ [variant.attribute]: variant.value }));
  const publish = input.actor.master;
  const now = new Date();

  await db.$transaction(async (tx) => {
    // A concurrent import of the same code fails on the unique productCode below and rolls back.
    const allocated = await tx.$queryRaw<{ sku: string }[]>`SELECT allocate_product_sku(${vendor.name}) AS sku`;
    const sku = allocated[0]?.sku;
    if (!sku) throw new Error("Product SKU allocation returned no SKU.");
    await tx.product.create({
      data: {
        id: productId,
        name: title,
        slug: `${slugify(title)}-${randomUUID().slice(0, 8)}`,
        description: cleanDsbdDescription(product.details, title),
        price,
        vendorPrice: price,
        currency: "BDT",
        image: imageUrls[0],
        images: imageUrls,
        stock: quantity,
        sku,
        categoryId,
        vendorId: vendor.id,
        // Delivery: the normal GramerBazaar courier rates by weight (the supplier API gives no weight).
        shippingIncluded: false,
        shippingWeight: dsbdShippingWeightGrams(),
        weightUnit: "g",
        variants: variants.length ? attributes.map((entry) => variantLabel(entry)) : [],
        isActive: true,
        // Master Admin publishes directly; a Sub-Admin's import waits for approval like their other products.
        isApproved: publish,
        approvalStatus: publish ? "APPROVED" : "PENDING",
        status: publish ? "ACTIVE" : "DRAFT",
        reviewedAt: publish ? now : undefined,
        adminModifiedById: input.actor.id,
        adminModifiedAt: now
      }
    });
    if (variants.length) {
      await tx.productVariant.createMany({
        data: variants.map((variant, index) => ({
          id: variantIds[index], productId,
          size: /size|সাইজ/i.test(variant.attribute) ? variant.value : "",
          color: /colou?r|রং|রঙ/i.test(variant.attribute) ? variant.value : "",
          attributes: attributes[index], sku: `${sku}-${index + 1}`, priceAdjustment: 0, stock: quantity
        }))
      });
    }
    await tx.productMedia.createMany({
      data: media.map((item) => ({ id: item.id, productId, type: "IMAGE" as const, contentType: item.image.contentType, data: item.image.data, position: item.position })) satisfies Prisma.ProductMediaCreateManyInput[]
    });
    await tx.dropshippingBdProductLink.create({
      data: {
        productId, productCode: product.productCode, supplierProductId: product.supplierProductId, supplierName: product.name.slice(0, 300),
        costPrice: cost, suggestedPrice: suggested, priceLocked, syncStatus: inStock ? "OK" : "OUT_OF_STOCK", lastSyncedAt: now, importedById: input.actor.id,
        variants: { create: variants.map((variant, index) => ({ supplierVariantId: variant.variantId, attribute: variant.attribute.slice(0, 80), value: variant.value.slice(0, 120), productVariantId: variantIds[index] })) }
      }
    });
  }, { maxWait: 10_000, timeout: 60_000 }).catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002") throw new DsbdImportError("DUPLICATE", "This product was just imported by someone else.");
    throw error;
  });

  return { productId, name: title, price, cost, minimum: dsbdMinimumPrice(cost), images: images.length, variants: variants.length, published: publish, store: vendor.name };
}

/** Admin selling-price edit: at least cost + 10%; locks the price so the sync never overwrites it. */
export async function setDsbdPrice(db: PrismaClient, productId: string, price: number) {
  const link = await db.dropshippingBdProductLink.findUnique({ where: { productId }, select: { id: true, costPrice: true, productCode: true } });
  if (!link) throw new DsbdImportError("NOT_FOUND", "This product is not linked to Dropshipping.com.bd.");
  const problem = dsbdPriceProblem(price, link.costPrice);
  if (problem) throw new DsbdImportError("PRICE", problem);
  await db.$transaction([
    db.product.update({ where: { id: productId }, data: { price, vendorPrice: price } }),
    db.dropshippingBdProductLink.update({ where: { id: link.id }, data: { priceLocked: true, syncStatus: "OK" } })
  ]);
  return { productCode: link.productCode, price };
}

/** Admin: go back to the automatic price (suggested price / markup). */
export async function unlockDsbdPrice(db: PrismaClient, productId: string, markupPercent: number) {
  const link = await db.dropshippingBdProductLink.findUnique({ where: { productId }, select: { id: true, costPrice: true, suggestedPrice: true, productCode: true } });
  if (!link) throw new DsbdImportError("NOT_FOUND", "This product is not linked to Dropshipping.com.bd.");
  const price = dsbdDefaultPrice(link.costPrice, link.suggestedPrice, markupPercent);
  await db.$transaction([
    db.product.update({ where: { id: productId }, data: { price, vendorPrice: price } }),
    db.dropshippingBdProductLink.update({ where: { id: link.id }, data: { priceLocked: false } })
  ]);
  return { productCode: link.productCode, price };
}
