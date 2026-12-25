/**
 * DropBazar BD → GramerBazaar product import (BDT end to end, no currency conversion).
 * Creates an ACTIVE product in the GramerBazaar Official Store with GramerBazaar SKU and branding,
 * images stored as WebP in GramerBazaar's database, variants with their own prices and stock, and an
 * admin-only DropbazarProductLink (supplier ids, cost, suggested price). Delivery uses the normal
 * Bangladesh courier rates at checkout. Re-import of an existing supplier product updates it instead.
 */
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { ensureOfficialStore } from "@/lib/cj/official-store";
import { GENERAL_CATEGORY, matchGramerCategory } from "@/lib/dropbazar/categories";
import type { DropbazarCall } from "@/lib/dropbazar/client";
import { getDropbazarProduct, type DropbazarProduct } from "@/lib/dropbazar/catalog";
import { downloadSupplierImage, type StoredImage } from "@/lib/dropbazar/images";
import { dropbazarPrices, variantCost } from "@/lib/dropbazar/pricing";
import { cleanDropbazarDescription, cleanDropbazarTitle } from "@/lib/dropbazar/sanitize";
import { variantLabel } from "@/lib/product-variants";
import { assertSupplierStore, SUPPLIER_STORE_WHERE, SupplierStoreError } from "@/lib/supplier-payout";

export const MAX_DROPBAZAR_IMAGES = 8;
const MAX_VARIANTS = 50;

/** Shipping weight for the normal GramerBazaar courier rates (supplier weight when given, else DROPBAZAR_DEFAULT_WEIGHT_GRAMS, default 500 g). */
export function dropbazarShippingWeightGrams(product: { weightGrams?: number | null }, env: Record<string, string | undefined> = process.env) {
  if (product.weightGrams && product.weightGrams > 0) return Math.min(Math.round(product.weightGrams), 50_000);
  const fallback = Number(env.DROPBAZAR_DEFAULT_WEIGHT_GRAMS);
  return Number.isFinite(fallback) && fallback > 0 && fallback <= 50_000 ? Math.round(fallback) : 500;
}

/**
 * Store that receives an import, in order: the store chosen for this import → the default store in
 * DropBazar settings → the Sub-Admin's own store → the marketplace's own store (only when nothing is set).
 * A chosen store that does not exist or is not approved is refused rather than silently replaced.
 */
export async function resolveImportStore(db: PrismaClient, input: { vendorId?: string | null; actorId?: string | null }) {
  // Supplier payout safety: only marketplace-owned stores (no vendor payout is made for supplier products).
  if (input.vendorId) {
    try {
      return await assertSupplierStore(db, input.vendorId);
    } catch (error) {
      if (error instanceof SupplierStoreError) throw new DropbazarImportError("NO_STORE", error.message);
      throw error;
    }
  }
  const settings = await db.dropbazarSettings.findUnique({ where: { id: "default" }, select: { defaultVendorId: true } });
  if (settings?.defaultVendorId) {
    const store = await db.vendor.findFirst({ where: { id: settings.defaultVendorId, ...SUPPLIER_STORE_WHERE }, select: { id: true, name: true } });
    if (store) return store;
  }
  if (input.actorId) {
    const actor = await db.user.findUnique({ where: { id: input.actorId }, select: { role: true, isSubAdmin: true, vendor: { select: { id: true, name: true, isApproved: true, isMarketplaceOwned: true } } } });
    if ((actor?.role === "SUB_ADMIN" || actor?.isSubAdmin) && actor.vendor?.isApproved && actor.vendor.isMarketplaceOwned) return { id: actor.vendor.id, name: actor.vendor.name };
  }
  return ensureOfficialStore(db);
}

export class DropbazarImportError extends Error {
  constructor(readonly code: "NOT_IMPORTABLE" | "NO_CATEGORY" | "NO_IMAGES" | "NO_STORE", message: string) {
    super(message);
    this.name = "DropbazarImportError";
  }
}

const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9ঀ-৿]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "product";

/** Reasons a product cannot be imported (empty = importable). */
export function importProblems(product: DropbazarProduct) {
  const problems: string[] = [];
  if (!product.images.length) problems.push("no images");
  if (!(product.cost > 0)) problems.push("no valid price");
  if (!product.inStock) problems.push("out of stock");
  return problems;
}

function variantAttributes(variants: DropbazarProduct["variants"]) {
  return variants.map((variant) => ({ [variant.unit.charAt(0).toUpperCase() + variant.unit.slice(1)]: variant.attribute }));
}

/** Valid GramerBazaar category for an import: admin's choice, keyword match, else "General" (created once). */
export async function chooseCategory(db: PrismaClient, product: DropbazarProduct, categoryId?: string | null) {
  const categories = await db.category.findMany({ select: { id: true, name: true, slug: true } });
  if (categoryId && categories.some((category) => category.id === categoryId)) return categoryId;
  const matched = matchGramerCategory([...product.categories.map((category) => category.name), product.title], categories);
  if (matched) return matched;
  const general = categories.find((category) => category.slug === GENERAL_CATEGORY.slug || category.name.toLowerCase() === "general");
  if (general) return general.id;
  const created = await db.category.upsert({ where: { slug: GENERAL_CATEGORY.slug }, create: { ...GENERAL_CATEGORY }, update: {}, select: { id: true } });
  return created.id;
}

export async function importDropbazarProduct(
  deps: { db: PrismaClient; call: DropbazarCall; fetchImage?: typeof fetch },
  input: { supplierId: number; categoryId?: string | null; draft?: boolean; actorId?: string | null; markupPercent: number; listed?: DropbazarProduct | null; vendorId?: string | null }
) {
  const product = await getDropbazarProduct(deps.call, input.supplierId, input.listed ?? null);
  const existing = await deps.db.dropbazarProductLink.findUnique({ where: { supplierId: product.id }, select: { productId: true } });
  if (existing) return { productId: existing.productId, created: false as const, ...(await refreshDropbazarProduct(deps.db, product, input.markupPercent)) };
  const problems = importProblems(product);
  if (problems.length) throw new DropbazarImportError("NOT_IMPORTABLE", `Not importable: ${problems.join(", ")}.`);
  const categoryId = await chooseCategory(deps.db, product, input.categoryId);
  if (!categoryId) throw new DropbazarImportError("NO_CATEGORY", "Create at least one category before importing.");

  const downloads = await Promise.allSettled(product.images.slice(0, MAX_DROPBAZAR_IMAGES).map((url) => downloadSupplierImage(url, deps.fetchImage)));
  const images: StoredImage[] = downloads.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  const imageError = downloads.find((result) => result.status === "rejected") as PromiseRejectedResult | undefined;
  if (!images.length) throw new DropbazarImportError("NO_IMAGES", `None of the product images could be downloaded (${product.images.length} URL(s); ${imageError?.reason instanceof Error ? imageError.reason.message : "no image URLs"}).`);

  const variants = product.variants.slice(0, MAX_VARIANTS);
  const prices = dropbazarPrices({ cost: product.cost, suggestedPrice: product.suggestedPrice, variants }, input.markupPercent);
  const attributes = variantAttributes(variants);
  const title = cleanDropbazarTitle(product.title) || product.title;
  // Guard: Prisma rejects non-finite Decimals with a misleading "Argument `category` is missing".
  const numbers = { price: prices.basePrice, ...Object.fromEntries([...prices.variants].map(([id, entry]) => [`variant ${id}`, entry.price])) };
  const bad = Object.entries(numbers).filter(([, value]) => !Number.isFinite(value) || value <= 0);
  if (bad.length) throw new DropbazarImportError("NOT_IMPORTABLE", `Invalid price (${bad.map(([key, value]) => `${key}=${value}`).join(", ")}).`);
  const vendor = await resolveImportStore(deps.db, { vendorId: input.vendorId, actorId: input.actorId });
  const productId = randomUUID();
  const media = images.map((image, position) => ({ id: randomUUID(), image, position }));
  const imageUrls = media.map((item) => `/api/products/${productId}/media/${item.id}`);
  const variantIds = variants.map(() => randomUUID());

  await deps.db.$transaction(async (tx) => {
    const allocated = await tx.$queryRaw<{ sku: string }[]>`SELECT allocate_product_sku(${vendor.name}) AS sku`;
    const sku = allocated[0]?.sku;
    if (!sku) throw new Error("Product SKU allocation returned no SKU.");
    await tx.product.create({
      data: {
        id: productId,
        name: title,
        slug: `${slugify(title)}-${randomUUID().slice(0, 8)}`,
        description: cleanDropbazarDescription(product.description, title),
        price: prices.basePrice,
        vendorPrice: prices.basePrice,
        currency: "BDT",
        image: imageUrls[0],
        images: imageUrls,
        stock: product.stock,
        sku,
        brand: "GramerBazaar",
        categoryId,
        vendorId: vendor.id,
        // Delivery: the normal GramerBazaar courier rates (inside / outside Dhaka by weight), shipped from Dhaka.
        shippingIncluded: false,
        shippingWeight: dropbazarShippingWeightGrams(product),
        weightUnit: "g",
        variants: variants.length ? attributes.map((entry) => variantLabel(entry)) : [],
        isActive: true,
        isApproved: true,
        approvalStatus: "APPROVED",
        status: input.draft ? "DRAFT" : "ACTIVE",
        reviewedAt: new Date(),
        adminModifiedById: input.actorId ?? undefined,
        adminModifiedAt: input.actorId ? new Date() : undefined
      }
    });
    if (variants.length) {
      await tx.productVariant.createMany({
        data: variants.map((variant, index) => ({
          id: variantIds[index], productId,
          size: /size|সাইজ/i.test(variant.unit) ? variant.attribute : "",
          color: /colou?r|রং|রঙ/i.test(variant.unit) ? variant.attribute : "",
          attributes: attributes[index], sku: `${sku}-${index + 1}`,
          priceAdjustment: prices.variants.get(variant.id)?.adjustment ?? 0, stock: variant.stock
        }))
      });
    }
    await tx.productMedia.createMany({
      data: media.map((item) => ({ id: item.id, productId, type: "IMAGE" as const, contentType: item.image.contentType, data: item.image.data, position: item.position })) satisfies Prisma.ProductMediaCreateManyInput[]
    });
    await tx.dropbazarProductLink.create({
      data: {
        productId, supplierId: product.id, supplierTitle: product.title.slice(0, 300), costPrice: prices.baseCost, suggestedPrice: product.suggestedPrice,
        supplierCategory: product.categories.map((category) => category.name).join(" / ").slice(0, 300) || null, lastSyncedAt: new Date(),
        variants: { create: variants.map((variant, index) => ({ supplierVariantId: variant.id, unit: variant.unit, attribute: variant.attribute, costPrice: variantCost(variant.price, product.cost), productVariantId: variantIds[index] })) }
      }
    });
  }, { maxWait: 10_000, timeout: 60_000 });
  return { productId, created: true as const, name: title, price: prices.basePrice, cost: prices.baseCost, images: images.length, variants: variants.length };
}

/** Price and stock refresh from the supplier (price kept when an admin locked it). */
export async function refreshDropbazarProduct(db: PrismaClient, product: DropbazarProduct, markupPercent: number) {
  const link = await db.dropbazarProductLink.findUnique({ where: { supplierId: product.id }, include: { variants: true, product: { select: { id: true, price: true, status: true, shippingWeight: true } } } });
  if (!link) return { changed: false };
  const prices = dropbazarPrices({ cost: product.cost, suggestedPrice: product.suggestedPrice, variants: product.variants }, markupPercent);
  const byId = new Map(product.variants.map((variant) => [variant.id, variant]));
  await db.$transaction(async (tx) => {
    for (const variant of link.variants) {
      const supplier = byId.get(variant.supplierVariantId);
      await tx.dropbazarVariantLink.update({ where: { id: variant.id }, data: { costPrice: supplier ? variantCost(supplier.price, product.cost) : variant.costPrice } });
      if (variant.productVariantId) {
        await tx.productVariant.update({ where: { id: variant.productVariantId }, data: { stock: supplier ? supplier.stock : 0, ...(link.priceLocked ? {} : { priceAdjustment: prices.variants.get(variant.supplierVariantId)?.adjustment ?? 0 }) } });
      }
    }
    await tx.product.update({ where: { id: link.productId }, data: { stock: product.stock, ...(link.priceLocked ? {} : { price: prices.basePrice, vendorPrice: prices.basePrice }) } });
    await tx.dropbazarProductLink.update({ where: { id: link.id }, data: { costPrice: prices.baseCost, suggestedPrice: product.suggestedPrice, lastSyncedAt: new Date(), syncStatus: product.inStock ? "OK" : "OUT_OF_STOCK", lastError: null } });
    await tx.productShippingOption.deleteMany({ where: { productId: link.productId, source: "DROPBAZAR" } });
    if (!link.product.shippingWeight || Number(link.product.shippingWeight) <= 0) {
      await tx.product.update({ where: { id: link.productId }, data: { shippingWeight: dropbazarShippingWeightGrams(product), weightUnit: "g", shippingIncluded: false } });
    }
  }, { maxWait: 10_000, timeout: 30_000 });
  return { changed: Number(link.product.price) !== prices.basePrice, price: link.priceLocked ? Number(link.product.price) : prices.basePrice, stock: product.stock };
}
