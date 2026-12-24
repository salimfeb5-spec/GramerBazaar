import { z } from "zod";
import type { Prisma, PrismaClient } from "@prisma/client";

/** Admin → Marketplace → Stores. Paid orders count toward revenue; cancelled/refunded/unpaid ones do not. */
export const STORE_REVENUE_ORDER_STATUSES = ["PAID", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "DELIVERY_PENDING_CONFIRMATION", "RETURN_WINDOW_ACTIVE", "PAYOUT_READY", "PAID_OUT", "COMPLETED"] as const;

export type StoreStats = { products: number; liveProducts: number; pendingProducts: number; orders: number; unitsSold: number; revenue: number; openShipments: number };

const emptyStats = (): StoreStats => ({ products: 0, liveProducts: 0, pendingProducts: 0, orders: 0, unitsSold: 0, revenue: 0, openShipments: 0 });

/** Per-store performance numbers for a set of stores (a few grouped queries, not one per store). */
export async function storeStats(db: PrismaClient, vendorIds: string[]): Promise<Map<string, StoreStats>> {
  const stats = new Map(vendorIds.map((id) => [id, emptyStats()]));
  if (!vendorIds.length) return stats;
  const [products, live, pending, items, orderPairs, shipments] = await Promise.all([
    db.product.groupBy({ by: ["vendorId"], where: { vendorId: { in: vendorIds }, deletedAt: null }, _count: { _all: true } }),
    db.product.groupBy({ by: ["vendorId"], where: { vendorId: { in: vendorIds }, deletedAt: null, status: "ACTIVE", isApproved: true }, _count: { _all: true } }),
    db.product.groupBy({ by: ["vendorId"], where: { vendorId: { in: vendorIds }, deletedAt: null, approvalStatus: "PENDING" }, _count: { _all: true } }),
    db.orderItem.findMany({ where: { vendorId: { in: vendorIds }, order: { status: { in: [...STORE_REVENUE_ORDER_STATUSES] } } }, select: { vendorId: true, unitPrice: true, quantity: true } }),
    db.orderItem.groupBy({ by: ["vendorId", "orderId"], where: { vendorId: { in: vendorIds }, order: { status: { in: [...STORE_REVENUE_ORDER_STATUSES] } } } }),
    db.shipment.groupBy({ by: ["vendorId"], where: { vendorId: { in: vendorIds }, status: { in: ["PENDING", "SHIPPED", "LABEL_CREATED", "TRACKING_UNAVAILABLE", "IN_TRANSIT", "OUT_FOR_DELIVERY", "FAILED_ATTEMPT", "AVAILABLE_FOR_PICKUP", "EXCEPTION"] } }, _count: { _all: true } })
  ]);
  for (const row of products) if (row.vendorId) stats.get(row.vendorId)!.products = row._count._all;
  for (const row of live) if (row.vendorId) stats.get(row.vendorId)!.liveProducts = row._count._all;
  for (const row of pending) if (row.vendorId) stats.get(row.vendorId)!.pendingProducts = row._count._all;
  for (const item of items) {
    const entry = item.vendorId ? stats.get(item.vendorId) : undefined;
    if (!entry) continue;
    entry.unitsSold += item.quantity;
    entry.revenue += Number(item.unitPrice) * item.quantity;
  }
  for (const pair of orderPairs) if (pair.vendorId) stats.get(pair.vendorId)!.orders += 1;
  for (const row of shipments) if (row.vendorId) stats.get(row.vendorId)!.openShipments = row._count._all;
  for (const entry of stats.values()) entry.revenue = Math.round(entry.revenue * 100) / 100;
  return stats;
}

const optionalText = (max: number) => z.string().trim().max(max).optional().transform((value) => value ? value : null);

export const storeDetailsSchema = z.object({
  name: z.string().trim().min(2, "Store name must be at least 2 characters.").max(80),
  description: optionalText(2000),
  addressLine: optionalText(160),
  addressLine2: optionalText(160),
  city: optionalText(80),
  district: optionalText(80),
  state: optionalText(80),
  postalCode: optionalText(20)
});
export type StoreDetailsInput = z.infer<typeof storeDetailsSchema>;

const STORE_FIELDS = ["name", "description", "addressLine", "addressLine2", "city", "district", "state", "postalCode"] as const;

/**
 * Master Admin edits a store's public details. The store URL (slug), owner, payouts and verification are untouched.
 * Every change is written to the admin audit log with before/after values. Returns the changed fields.
 */
export async function updateStoreDetails(db: PrismaClient, vendorId: string, input: StoreDetailsInput, actor: { id: string }) {
  const store = await db.vendor.findUnique({ where: { id: vendorId }, select: { id: true, name: true, description: true, addressLine: true, addressLine2: true, city: true, district: true, state: true, postalCode: true, user: { select: { email: true } } } });
  if (!store) return { ok: false as const, error: "Store not found." };
  if (input.name.toLowerCase() !== store.name.toLowerCase()) {
    const clash = await db.vendor.findFirst({ where: { id: { not: vendorId }, name: { equals: input.name, mode: "insensitive" } }, select: { id: true } });
    if (clash) return { ok: false as const, error: "Another store already uses that name." };
  }
  const before: Record<string, string | null> = {};
  const after: Record<string, string | null> = {};
  for (const field of STORE_FIELDS) {
    const previous = store[field] ?? null;
    const next = input[field] ?? null;
    if (previous !== next) { before[field] = previous; after[field] = next; }
  }
  const changed = Object.keys(after);
  if (!changed.length) return { ok: true as const, changed };
  await db.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.vendor.update({ where: { id: vendorId }, data: after });
    await tx.adminAccountAudit.create({ data: { actorId: actor.id, targetId: vendorId, targetEmail: store.user?.email ?? null, targetRole: "STORE", action: "store_details_updated", detail: { before, after } } });
  });
  return { ok: true as const, changed };
}
