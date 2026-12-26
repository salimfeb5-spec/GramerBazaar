/**
 * Supplier payout safety (Dropshipping.com.bd, DropBazar BD and ResellAPI).
 *
 * Supplier-sourced products are GramerBazaar's own sales: the customer pays GramerBazaar, GramerBazaar
 * pays the supplier, and no third-party vendor is paid for them.
 *
 *   1. They may only live in marketplace-owned stores (import, settings default, store transfer).
 *   2. At checkout each supplier order item records supplierSource + supplierUnitCost (snapshot),
 *      vendorEarnings = ৳0 and marketplaceFee = the whole line (so the existing shares still add up
 *      to the sale for refunds and affiliate accounting).
 *   3. Payout allocation skips supplier items, by snapshot and by product link, whatever the store.
 *   4. Gross difference = selling price − supplier cost. It is NOT final profit: delivery, payment
 *      and other fees, refunds and returns come out of it later.
 *
 * CJ keeps its own rules (official/Sub-Admin stores, payout-guard.ts) and is not handled here.
 */
import type { Prisma, PrismaClient } from "@prisma/client";

export const SUPPLIER_SOURCES = ["DROPSHIPPING_BD", "DROPBAZAR", "RESELLAPI"] as const;
export type SupplierSource = (typeof SUPPLIER_SOURCES)[number];

export class SupplierStoreError extends Error {
  constructor(message: string) { super(message); this.name = "SupplierStoreError"; }
}

export const SUPPLIER_STORE_RULE = "Supplier products (Dropshipping.com.bd, DropBazar BD, ResellAPI) can only be in a GramerBazaar-owned store, because GramerBazaar pays the supplier and no vendor payout is made for them.";

/** Store filter for import / transfer pickers: approved, marketplace-owned stores only. */
export const SUPPLIER_STORE_WHERE = { isApproved: true, isMarketplaceOwned: true } satisfies Prisma.VendorWhereInput;

/** Throws SupplierStoreError unless the store exists, is approved and is marketplace-owned. */
export async function assertSupplierStore(db: Pick<PrismaClient, "vendor">, vendorId: string) {
  const store = await db.vendor.findUnique({ where: { id: vendorId }, select: { id: true, name: true, isApproved: true, isMarketplaceOwned: true } });
  if (!store) throw new SupplierStoreError("The selected store no longer exists.");
  if (!store.isApproved) throw new SupplierStoreError(`Store "${store.name}" is not approved, so its products would not be shown.`);
  if (!store.isMarketplaceOwned) throw new SupplierStoreError(`“${store.name}” is an independent vendor store. ${SUPPLIER_STORE_RULE}`);
  return { id: store.id, name: store.name };
}

/** Order items that can create a vendor payout: not supplier-sourced (snapshot) and not linked to a supplier product. */
export const VENDOR_PAYABLE_ITEM = {
  supplierSource: null,
  product: { dropbazarLink: { is: null }, dropshippingBdLink: { is: null }, resellapiLink: { is: null } }
} satisfies Prisma.OrderItemWhereInput;

type SupplierProduct = {
  dropbazarLink?: { costPrice: number; variants: Array<{ productVariantId: string | null; costPrice: number }> } | null;
  dropshippingBdLink?: { costPrice: number } | null;
  resellapiLink?: { costPrice: number; variants: Array<{ productVariantId: string | null; costPrice: number | null }> } | null;
};

/** Supplier source and unit cost (whole Taka) for a checkout line, or null for a normal vendor product. */
export function supplierSnapshot(product: SupplierProduct, productVariantId: string | null | undefined): { source: SupplierSource; unitCost: number } | null {
  if (product.dropshippingBdLink) return { source: "DROPSHIPPING_BD", unitCost: product.dropshippingBdLink.costPrice };
  if (product.resellapiLink) {
    const variant = productVariantId ? product.resellapiLink.variants.find((entry) => entry.productVariantId === productVariantId) : null;
    return { source: "RESELLAPI", unitCost: variant?.costPrice ?? product.resellapiLink.costPrice };
  }
  if (product.dropbazarLink) {
    const variant = productVariantId ? product.dropbazarLink.variants.find((entry) => entry.productVariantId === productVariantId) : null;
    return { source: "DROPBAZAR", unitCost: variant?.costPrice ?? product.dropbazarLink.costPrice };
  }
  return null;
}

/**
 * Shares of one checkout line. Normal products: vendor / marketplace as before.
 * Supplier products: vendor ৳0, marketplace keeps the whole line (it pays the supplier from it).
 */
export function lineShares(input: { lineTotal: number; vendorShare: number; marketplaceShare: number; hasVendor: boolean; supplier: boolean }) {
  if (!input.hasVendor) return { vendorEarnings: 0, marketplaceFee: 0 };
  if (input.supplier) return { vendorEarnings: 0, marketplaceFee: input.lineTotal };
  return { vendorEarnings: input.vendorShare, marketplaceFee: input.marketplaceShare };
}

/** Gross difference before delivery and fees: Σ (unit price − supplier unit cost) × quantity. Not final profit. */
export function supplierGrossDifference(items: Array<{ unitPrice: number | { toString(): string }; quantity: number; supplierUnitCost: number | { toString(): string } | null }>) {
  let sales = 0; let cost = 0;
  for (const item of items) {
    if (item.supplierUnitCost === null) continue;
    sales += Number(item.unitPrice) * item.quantity;
    cost += Number(item.supplierUnitCost) * item.quantity;
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  return { sales: round(sales), supplierCost: round(cost), grossDifference: round(sales - cost) };
}
