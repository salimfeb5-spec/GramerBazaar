/**
 * ResellAPI → GramerBazaar product import. Separate integration: own link tables and identifier (slug).
 *
 *   1. Fresh product detail from ResellAPI (one call per product): cost, stock, images, variants.
 *   2. Duplicate check on ResellapiProductLink.slug (unique).
 *   3. Images downloaded and stored as WebP; supplier names, links and phone numbers removed from text.
 *   4. Only into a GramerBazaar-owned store (supplier payout safety). Master Admin → published;
 *      Sub-Admin → DRAFT waiting for approval.
 *   5. Variants → ProductVariant rows; a variant's own cost (when ResellAPI returns one) is kept on the
 *      variant link and its price difference becomes the variant's price adjustment.
 */
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { MISC_CATEGORY, matchRaCategory } from "@/lib/resellapi/categories";
import type { RaProduct } from "@/lib/resellapi/catalog";
import { downloadSupplierImage, type StoredImage } from "@/lib/resellapi/images";
import { raDefaultPrice, raMinimumPrice, raPriceProblem } from "@/lib/resellapi/pricing";
import { cleanRaDescription, cleanRaTitle } from "@/lib/resellapi/sanitize";
import { variantLabel } from "@/lib/product-variants";
import { assertSupplierStore, SupplierStoreError } from "@/lib/supplier-payout";

export const RA_MAX_IMAGES = 8;
const MAX_VARIANTS = 50;

export class RaImportError extends Error {
  constructor(readonly code: "DUPLICATE" | "NOT_IMPORTABLE" | "NO_STORE" | "NO_IMAGES" | "PRICE" | "NOT_FOUND" | "MISSING_FIELDS", message: string) {
    super(message);
    this.name = "RaImportError";
  }
}

export function raShippingWeightGrams(env: Record<string, string | undefined> = process.env) {
  const value = Number(env.RESELLAPI_DEFAULT_WEIGHT_GRAMS);
  return Number.isFinite(value) && value > 0 && value <= 50_000 ? Math.round(value) : 500;
}

const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9ঀ-৿]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "product";

export function catalogRowToProduct(row: { slug: string; supplierId: string | null; name: string; category: string | null; categorySlug: string | null; source: string | null; sourceSlug: string | null; sourceProductId: string | null; cost: number | null; suggestedPrice: number | null; inStock: boolean | null; stock: number | null; status: string | null; images: unknown; variants: unknown; description: string | null; supplierUpdatedAt: Date | null }): RaProduct {
  return {
    ...row,
    images: Array.isArray(row.images) ? row.images.filter((url): url is string => typeof url === "string") : [],
    variants: Array.isArray(row.variants) ? (row.variants as RaProduct["variants"]) : []
  };
}

/** Reasons a product cannot be imported (empty = importable). Missing fields are reported, never guessed. */
export function raImportProblems(product: RaProduct) {
  const problems: string[] = [];
  if (product.cost === null) problems.push("no dropshipper price in the API response (Field Permissions)");
  else if (!(product.cost > 0)) problems.push("no valid supplier price");
  if (product.inStock === false || (product.stock !== null && product.stock <= 0)) problems.push("out of stock");
  if (product.status && /inactive|unpublish|disabled|draft|hidden|deleted/i.test(product.status)) problems.push(`not available (${product.status})`);
  if (!product.images.length) problems.push("no images in the API response");
  return problems;
}

export async function resolveRaStore(db: PrismaClient, vendorId?: string | null) {
  const id = vendorId || (await db.resellapiSettings.findUnique({ where: { id: "default" }, select: { defaultVendorId: true } }))?.defaultVendorId;
  if (!id) throw new RaImportError("NO_STORE", "Choose the GramerBazaar store that will sell this product.");
  try { return await assertSupplierStore(db, id); } catch (error) {
    if (error instanceof SupplierStoreError) throw new RaImportError("NO_STORE", error.message);
    throw error;
  }
}

export async function chooseRaCategory(db: PrismaClient, product: RaProduct, categoryId?: string | null) {
  const categories = await db.category.findMany({ select: { id: true, name: true, slug: true } });
  if (categoryId && categories.some((category) => category.id === categoryId)) return categoryId;
  const matched = matchRaCategory([product.category, product.name], categories);
  if (matched) return matched;
  const misc = categories.find((category) => category.slug === MISC_CATEGORY.slug || category.name.toLowerCase() === "miscellaneous");
  if (misc) return misc.id;
  return (await db.category.upsert({ where: { slug: MISC_CATEGORY.slug }, create: { ...MISC_CATEGORY }, update: {}, select: { id: true } })).id;
}

export type RaImportInput = {
  product: RaProduct;
  vendorId?: string | null;
  categoryId?: string | null;
  /** Admin-entered selling price (whole Taka). Locks the price against sync. */
  price?: number | null;
  markupPercent: number;
  inStockQuantity: number;
  actor: { id: string; master: boolean };
};

export async function importRaProduct(deps: { db: PrismaClient; fetchImage?: typeof fetch }, input: RaImportInput) {
  const { db } = deps;
  const product = input.product;
  const existing = await db.resellapiProductLink.findUnique({ where: { slug: product.slug }, select: { product: { select: { name: true } } } });
  if (existing) throw new RaImportError("DUPLICATE", `Already imported as “${existing.product.name}”.`);
  const problems = raImportProblems(product);
  if (problems.length) throw new RaImportError("NOT_IMPORTABLE", `Not importable: ${problems.join(", ")}.`);
  const cost = product.cost!;
  const priceLocked = input.price !== null && input.price !== undefined;
  const price = priceLocked ? Number(input.price) : raDefaultPrice(cost, product.suggestedPrice, input.markupPercent);
  const priceProblem = raPriceProblem(price, cost);
  if (priceProblem) throw new RaImportError("PRICE", priceProblem);

  const vendor = await resolveRaStore(db, input.vendorId);
  const categoryId = await chooseRaCategory(db, product, input.categoryId);
  const downloads = await Promise.allSettled(product.images.slice(0, RA_MAX_IMAGES).map((url) => downloadSupplierImage(url, deps.fetchImage)));
  const images: StoredImage[] = downloads.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  if (!images.length) {
    const failure = downloads.find((result) => result.status === "rejected") as PromiseRejectedResult | undefined;
    throw new RaImportError("NO_IMAGES", `None of the product images could be downloaded (${failure?.reason instanceof Error ? failure.reason.message : "no image URLs"}).`);
  }

  const variants = product.variants.filter((variant) => variant.inStock !== false && (variant.stock === null || variant.stock > 0)).slice(0, MAX_VARIANTS);
  const quantity = (stock: number | null) => (stock !== null ? Math.max(0, Math.min(10_000, stock)) : Math.max(1, Math.min(10_000, Math.round(input.inStockQuantity))));
  const title = cleanRaTitle(product.name) || product.slug;
  const productId = randomUUID();
  const media = images.map((image, position) => ({ id: randomUUID(), image, position }));
  const imageUrls = media.map((item) => `/api/products/${productId}/media/${item.id}`);
  const variantIds = variants.map(() => randomUUID());
  const attributes = variants.map((variant) => (Object.keys(variant.attributes).length ? variant.attributes : { Option: variant.label }));
  const totalStock = variants.length ? variants.reduce((sum, variant) => sum + quantity(variant.stock), 0) : quantity(product.stock);
  const publish = input.actor.master;
  const now = new Date();

  await db.$transaction(async (tx) => {
    const allocated = await tx.$queryRaw<{ sku: string }[]>`SELECT allocate_product_sku(${vendor.name}) AS sku`;
    const sku = allocated[0]?.sku;
    if (!sku) throw new Error("Product SKU allocation returned no SKU.");
    await tx.product.create({
      data: {
        id: productId, name: title, slug: `${slugify(title)}-${randomUUID().slice(0, 8)}`,
        description: cleanRaDescription(product.description ?? "", title),
        price, vendorPrice: price, currency: "BDT", image: imageUrls[0], images: imageUrls, stock: totalStock, sku, categoryId, vendorId: vendor.id,
        shippingIncluded: false, shippingWeight: raShippingWeightGrams(), weightUnit: "g",
        variants: variants.length ? attributes.map((entry) => variantLabel(entry)) : [],
        isActive: true, isApproved: publish, approvalStatus: publish ? "APPROVED" : "PENDING", status: publish ? "ACTIVE" : "DRAFT",
        reviewedAt: publish ? now : undefined, adminModifiedById: input.actor.id, adminModifiedAt: now
      }
    });
    if (variants.length) {
      await tx.productVariant.createMany({
        data: variants.map((variant, index) => ({
          id: variantIds[index], productId,
          size: Object.entries(attributes[index]).find(([key]) => /size|সাইজ/i.test(key))?.[1] ?? "",
          color: Object.entries(attributes[index]).find(([key]) => /colou?r|রং|রঙ/i.test(key))?.[1] ?? "",
          attributes: attributes[index], sku: `${sku}-${index + 1}`,
          // A variant that costs the supplier more sells for the same difference more.
          priceAdjustment: variant.cost !== null && variant.cost > cost ? variant.cost - cost : 0,
          stock: quantity(variant.stock)
        }))
      });
    }
    await tx.productMedia.createMany({ data: media.map((item) => ({ id: item.id, productId, type: "IMAGE" as const, contentType: item.image.contentType, data: item.image.data, position: item.position })) satisfies Prisma.ProductMediaCreateManyInput[] });
    await tx.resellapiProductLink.create({
      data: {
        productId, slug: product.slug, supplierId: product.supplierId, source: product.source, sourceSlug: product.sourceSlug, sourceProductId: product.sourceProductId,
        supplierName: product.name.slice(0, 300), costPrice: cost, suggestedPrice: product.suggestedPrice, priceLocked, syncStatus: "OK", lastSyncedAt: now, importedById: input.actor.id,
        variants: { create: variants.map((variant, index) => ({ variantKey: variant.key.slice(0, 120), label: variant.label, costPrice: variant.cost, productVariantId: variantIds[index] })) }
      }
    });
  }, { maxWait: 10_000, timeout: 60_000 }).catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002") throw new RaImportError("DUPLICATE", "This product was just imported by someone else.");
    throw error;
  });
  return { productId, name: title, price, cost, minimum: raMinimumPrice(cost), images: images.length, variants: variants.length, published: publish, store: vendor.name };
}

export async function setRaPrice(db: PrismaClient, productId: string, price: number) {
  const link = await db.resellapiProductLink.findUnique({ where: { productId }, select: { id: true, costPrice: true, slug: true } });
  if (!link) throw new RaImportError("NOT_FOUND", "This product is not linked to ResellAPI.");
  const problem = raPriceProblem(price, link.costPrice);
  if (problem) throw new RaImportError("PRICE", problem);
  await db.$transaction([
    db.product.update({ where: { id: productId }, data: { price, vendorPrice: price } }),
    db.resellapiProductLink.update({ where: { id: link.id }, data: { priceLocked: true } })
  ]);
  return { slug: link.slug, price };
}

export async function unlockRaPrice(db: PrismaClient, productId: string, markupPercent: number) {
  const link = await db.resellapiProductLink.findUnique({ where: { productId }, select: { id: true, costPrice: true, suggestedPrice: true, slug: true } });
  if (!link) throw new RaImportError("NOT_FOUND", "This product is not linked to ResellAPI.");
  const price = raDefaultPrice(link.costPrice, link.suggestedPrice, markupPercent);
  await db.$transaction([
    db.product.update({ where: { id: productId }, data: { price, vendorPrice: price } }),
    db.resellapiProductLink.update({ where: { id: link.id }, data: { priceLocked: false } })
  ]);
  return { slug: link.slug, price };
}
