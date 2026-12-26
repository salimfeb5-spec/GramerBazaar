/**
 * Admin → Products (catalog management): unpublish, soft delete (Trash), restore, permanent delete
 * and price editing for every product, including CJ and DropBazar imports.
 *
 * Unpublish = status HIDDEN (admin moderation state: vendors cannot undo it).
 * Delete    = Unpublish + deletedAt (shown in Trash). Restore brings back the status the product had.
 * Permanent delete only from Trash, and never for products with order history.
 */
import { resolveSubcategoryId, SubcategoryError } from "@/lib/subcategories";
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient, ProductStatus } from "@prisma/client";
import { isModeratedProductStatus } from "@/lib/product-status";
import { SUPPLIER_STORE_RULE } from "@/lib/supplier-payout";

export type CatalogAction = "unpublish" | "delete" | "restore" | "purge";

/** Actions only the Master Admin may perform (see admin-roles.ts). Restore is owner-only for Trash items. */
export const OWNER_ONLY_CATALOG_ACTIONS: readonly CatalogAction[] = ["delete", "purge"];
export function catalogActionAllowed(action: CatalogAction, isOwner: boolean) {
  return isOwner || !OWNER_ONLY_CATALOG_ACTIONS.includes(action);
}

/**
 * Customer-facing price fields from the admin's Selling Price (what customers pay) and optional
 * Original Price (shown struck through with the discount %). Equal prices = no discount.
 */
export function priceFields(sellingPrice: number, originalPrice: number | null) {
  if (!(sellingPrice > 0) || !Number.isFinite(sellingPrice)) throw new Error("Enter a selling price above 0.");
  if (originalPrice !== null) {
    if (!(originalPrice > 0) || !Number.isFinite(originalPrice)) throw new Error("The original price must be above 0.");
    if (originalPrice < sellingPrice) throw new Error("The original price must be higher than the selling price (or leave it empty).");
    if (round2(originalPrice) > round2(sellingPrice)) return { price: round2(sellingPrice), compareAt: round2(originalPrice) };
  }
  return { price: round2(sellingPrice), compareAt: null };
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Profit per unit and margin % on the price the customer pays. */
export function profitOf(customerPrice: number, cost: number | null) {
  if (cost === null || !Number.isFinite(cost)) return null;
  const profit = round2(customerPrice - cost);
  return { profit, margin: customerPrice > 0 ? Math.round((profit / customerPrice) * 1000) / 10 : 0 };
}

type Actor = { id: string; name: string; isOwner?: boolean };

async function audit(tx: Prisma.TransactionClient, product: { id: string; name: string; vendorId: string | null; vendor: { name: string } | null }, action: string, fromStatus: ProductStatus, toStatus: ProductStatus, actor: Actor) {
  await tx.productModerationAudit.create({
    data: { id: randomUUID(), productId: product.id, productName: product.name, vendorId: product.vendorId, vendorName: product.vendor?.name ?? null, action, fromStatus, toStatus, adminId: actor.id, adminName: actor.name }
  });
}

export async function applyCatalogAction(db: PrismaClient, action: CatalogAction, productIds: string[], actor: Actor) {
  const products = await db.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, name: true, status: true, isApproved: true, deletedAt: true, hiddenFromStatus: true, vendorId: true, vendor: { select: { name: true } } }
  });
  let changed = 0;
  const skipped: Array<{ id: string; name: string; reason: string }> = [];
  if (!catalogActionAllowed(action, Boolean(actor.isOwner))) throw new CatalogPermissionError();
  for (const product of products) {
    // Restore from Trash: Master Admin only. Sub-Admins may only republish unpublished (not deleted) products.
    if (action === "restore" && product.deletedAt && !actor.isOwner) {
      skipped.push({ id: product.id, name: product.name, reason: "Only the Master Admin can restore products from Trash." });
      continue;
    }
    if (action === "purge") {
      if (!product.deletedAt) { skipped.push({ id: product.id, name: product.name, reason: "Move it to Trash first." }); continue; }
      const orders = await db.orderItem.count({ where: { productId: product.id } });
      if (orders) { skipped.push({ id: product.id, name: product.name, reason: "It has order history, so it stays in Trash (hidden from customers)." }); continue; }
      try {
        await db.$transaction(async (tx) => {
          await audit(tx, product, "PURGE", product.status, product.status, actor);
          await tx.product.delete({ where: { id: product.id } });
        });
        changed += 1;
      } catch {
        skipped.push({ id: product.id, name: product.name, reason: "Linked records prevent permanent deletion; it stays in Trash." });
      }
      continue;
    }
    await db.$transaction(async (tx) => {
      const moderated = isModeratedProductStatus(product.status);
      if (action === "unpublish") {
        if (product.status === "HIDDEN") return;
        await tx.product.update({ where: { id: product.id }, data: { status: "HIDDEN", isActive: false, hiddenAt: new Date(), hiddenBy: actor.id, hiddenReason: "Unpublished by admin", hiddenFromStatus: moderated ? product.hiddenFromStatus : product.status, adminModifiedAt: new Date(), adminModifiedById: actor.id } });
        await audit(tx, product, "UNPUBLISH", product.status, "HIDDEN", actor);
      } else if (action === "delete") {
        if (product.deletedAt) return;
        await tx.product.update({ where: { id: product.id }, data: { deletedAt: new Date(), deletedById: actor.id, status: "HIDDEN", isActive: false, isFeatured: false, hiddenAt: new Date(), hiddenBy: actor.id, hiddenReason: "Deleted by admin", hiddenFromStatus: moderated ? product.hiddenFromStatus : product.status, adminModifiedAt: new Date(), adminModifiedById: actor.id } });
        await audit(tx, product, "DELETE", product.status, "HIDDEN", actor);
      } else {
        if (!product.deletedAt && !moderated) return;
        const back: ProductStatus = product.hiddenFromStatus && !isModeratedProductStatus(product.hiddenFromStatus) ? product.hiddenFromStatus : "ACTIVE";
        await tx.product.update({ where: { id: product.id }, data: { deletedAt: null, deletedById: null, status: back, isActive: product.isApproved && back !== "DRAFT", hiddenAt: null, hiddenBy: null, hiddenReason: null, hiddenFromStatus: null, adminModifiedAt: new Date(), adminModifiedById: actor.id } });
        await audit(tx, product, "RESTORE", product.status, back, actor);
      }
      changed += 1;
    });
  }
  return { changed, skipped, missing: productIds.length - products.length };
}

/** A selling price the supplier would not accept (shown to the admin as-is). */
export class CatalogPriceError extends Error {}

export class CatalogPermissionError extends Error {
  constructor() { super("Only the Master Admin can delete products, restore them from Trash or delete them permanently."); }
}

/** Admin price edit. Supplier-linked prices are locked so the supplier sync no longer overwrites them. */
export async function updateCatalogProduct(db: PrismaClient, productId: string, input: { name?: string; stock?: number | null; sellingPrice: number; originalPrice: number | null; categoryId?: string; subcategoryId?: string | null }, actor: Actor) {
  const fields = priceFields(input.sellingPrice, input.originalPrice);
  const product = await db.product.findUnique({ where: { id: productId }, select: { id: true, categoryId: true, subcategoryId: true, productVariants: { select: { id: true } }, dropbazarLink: { select: { id: true } }, dropshippingBdLink: { select: { id: true, costPrice: true } }, resellapiLink: { select: { id: true, costPrice: true } }, cjLink: { select: { id: true } } } });
  if (!product) throw new Error("That product could not be found.");
  // Dropshipping.com.bd: the supplier holds orders priced below its cost + 10% for review.
  if (product.dropshippingBdLink && fields.price < Math.ceil(product.dropshippingBdLink.costPrice * 1.1 - 1e-9)) throw new CatalogPriceError(`The supplier requires at least ৳${Math.ceil(product.dropshippingBdLink.costPrice * 1.1 - 1e-9)} (supplier cost ৳${product.dropshippingBdLink.costPrice} + 10%).`);
  // ResellAPI: GramerBazaar's own rule — never sell below the supplier cost.
  if (product.resellapiLink && fields.price <= product.resellapiLink.costPrice) throw new CatalogPriceError(`The selling price must be above the supplier cost ৳${product.resellapiLink.costPrice}.`);
  // Main category → subcategory (optional; only sent by the edit window when it shows the pickers).
  let categoryFields: { categoryId?: string; subcategoryId?: string | null } = {};
  if (input.categoryId !== undefined) {
    const category = await db.category.findUnique({ where: { id: input.categoryId }, select: { id: true } });
    if (!category) throw new SubcategoryError("Choose an available main category.");
    categoryFields = { categoryId: category.id, subcategoryId: await resolveSubcategoryId(db, category.id, input.subcategoryId ?? null, product.subcategoryId) };
  }
  await db.$transaction(async (tx) => {
    await tx.product.update({
      where: { id: productId },
      data: {
        ...fields,
        ...categoryFields,
        // Supplier imports keep vendorPrice = price (no marketplace fee on them), as at import time.
        ...(product.dropbazarLink || product.dropshippingBdLink || product.resellapiLink || product.cjLink ? { vendorPrice: fields.price } : {}),
        ...(input.name ? { name: input.name } : {}),
        ...(input.stock !== undefined && input.stock !== null && !product.productVariants.length ? { stock: input.stock } : {}),
        adminModifiedAt: new Date(),
        adminModifiedById: actor.id
      }
    });
    if (product.dropbazarLink) await tx.dropbazarProductLink.update({ where: { id: product.dropbazarLink.id }, data: { priceLocked: true } });
    if (product.dropshippingBdLink) await tx.dropshippingBdProductLink.update({ where: { id: product.dropshippingBdLink.id }, data: { priceLocked: true } });
    if (product.resellapiLink) await tx.resellapiProductLink.update({ where: { id: product.resellapiLink.id }, data: { priceLocked: true } });
    if (product.cjLink) await tx.cjProductLink.update({ where: { id: product.cjLink.id }, data: { priceLocked: true } });
  });
  return fields;
}

export class StoreTransferError extends Error {
  constructor(message: string) { super(message); this.name = "StoreTransferError"; }
}

/**
 * Product transfer (Master Admin): moves ONE product to another existing store by changing only
 * Product.vendorId. Stores, vendor accounts, orders (OrderItem.vendorId), payouts, reviews and every
 * other product stay as they are. CJ products may only go to stores whose orders are sent to CJ
 * (the Official Store or a Sub-Admin store), so CJ fulfilment keeps working.
 */
export async function moveProductToStore(db: PrismaClient, productId: string, vendorId: string, actor: Actor, deps: { cjStores: (db: PrismaClient) => Promise<string[]> }) {
  if (!actor.isOwner) throw new StoreTransferError("Only the Master Admin can move a product to another store.");
  const [product, target] = await Promise.all([
    db.product.findUnique({ where: { id: productId }, select: { id: true, name: true, status: true, vendorId: true, vendor: { select: { name: true } }, cjLink: { select: { id: true } }, dropbazarLink: { select: { id: true } }, dropshippingBdLink: { select: { id: true } }, resellapiLink: { select: { id: true } } } }),
    db.vendor.findUnique({ where: { id: vendorId }, select: { id: true, name: true, isApproved: true, isMarketplaceOwned: true } })
  ]);
  if (!product) throw new StoreTransferError("That product could not be found.");
  if (!target || !target.isApproved) throw new StoreTransferError("Choose an existing, approved store.");
  if (product.vendorId === target.id) return { moved: false, storeName: target.name };
  // Supplier payout safety: supplier products stay in marketplace-owned stores (no vendor payout for them).
  if ((product.dropbazarLink || product.dropshippingBdLink || product.resellapiLink) && !target.isMarketplaceOwned) {
    throw new StoreTransferError(`“${target.name}” is an independent vendor store. ${SUPPLIER_STORE_RULE}`);
  }
  if (product.cjLink && !(await deps.cjStores(db)).includes(target.id)) {
    throw new StoreTransferError("CJ products can only be moved to the GramerBazaar Official Store or a Sub-Admin store, because CJ orders are sent only for those stores.");
  }
  await db.$transaction(async (tx) => {
    await tx.product.update({ where: { id: product.id }, data: { vendorId: target.id, adminModifiedAt: new Date(), adminModifiedById: actor.id } });
    await tx.productModerationAudit.create({
      data: { id: randomUUID(), productId: product.id, productName: product.name, vendorId: target.id, vendorName: target.name, action: "MOVE_STORE", fromStatus: product.status, toStatus: product.status, reason: `Moved from ${product.vendor?.name ?? "no store"} to ${target.name}`, adminId: actor.id, adminName: actor.name }
    });
  });
  return { moved: true, storeName: target.name };
}
