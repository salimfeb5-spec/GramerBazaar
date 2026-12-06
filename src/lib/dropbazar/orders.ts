/**
 * GramerBazaar order → DropBazar BD order (POST /orders), then status sync (webhook + polling).
 *
 *   checkout (cash on delivery) ──► queueDropbazarOrder (DB only) ──► forwardDropbazarOrder (API)
 *   DropBazar webhook / scheduled poll ──► applyDropbazarStatus ──► shipment + order status on GramerBazaar
 *
 * DropBazar is cash-on-delivery: its courier collects `reseller_price × qty + shipping_charge − discount`
 * from the customer. Orders already paid online are therefore NOT forwarded automatically (the courier
 * would collect twice); they are flagged NEEDS_ATTENTION for an admin to place manually.
 * external_order_id = GramerBazaar order number, so resending never duplicates (DropBazar idempotency).
 */
import type { DropbazarOrderStatus, PrismaClient } from "@prisma/client";
import type { CjTrackingEffects } from "@/lib/cj/tracking";
import { DropbazarApiError, type DropbazarCall } from "@/lib/dropbazar/client";
import { dropbazarDistricts, dropbazarThanas, matchPlace } from "@/lib/dropbazar/locations";
import { dropbazarLog } from "@/lib/dropbazar/log";

export type DropbazarOrderDeps = { db: PrismaClient; call: DropbazarCall; tracking?: CjTrackingEffects };

const MAX_ATTEMPTS = 5;
const OPEN: DropbazarOrderStatus[] = ["SENT", "PROCESSING", "SHIPPED"];

/** Order eligible for DropBazar: live cash-on-delivery order. */
export function isDropbazarForwardable(order: { paymentMethod: string; paymentStatus: string; status: string }) {
  return order.paymentMethod === "CASH_ON_DELIVERY" && order.paymentStatus === "PENDING" && !["CANCELLED", "REFUNDED"].includes(order.status);
}

/** 01XXXXXXXXX (DropBazar / Bangladeshi couriers expect the 11-digit local format). */
export function localBdPhone(value: string) {
  const digits = value.replace(/\D/g, "").replace(/^0088/, "").replace(/^88(?=01)/, "");
  return /^01[3-9]\d{8}$/.test(digits) ? digits : null;
}

/** Creates the DropbazarOrder row for an order containing DropBazar products (idempotent). DB only. */
export async function queueDropbazarOrder(db: PrismaClient, orderId: string) {
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: { id: true, orderNumber: true, paymentMethod: true, paymentStatus: true, status: true, dropbazarOrder: { select: { id: true } }, items: { select: { product: { select: { dropbazarLink: { select: { id: true } } } } } } }
  });
  if (!order || order.dropbazarOrder || !order.items.some((item) => item.product.dropbazarLink)) return null;
  const prepaid = order.paymentStatus === "PAID" && order.paymentMethod !== "CASH_ON_DELIVERY";
  if (!prepaid && !isDropbazarForwardable(order)) return null;
  const row = await db.dropbazarOrder.create({
    data: prepaid
      ? { orderId, status: "NEEDS_ATTENTION", attentionReason: "Paid online: place this order in the DropBazar dashboard with the delivery charge prepaid, so the courier does not collect cash again." }
      : { orderId, status: "QUEUED" }
  }).catch(() => null);
  return row;
}

type OrderForSupplier = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

async function loadOrder(db: PrismaClient, rowId: string) {
  return db.dropbazarOrder.findUnique({
    where: { id: rowId },
    include: {
      order: {
        select: {
          id: true, orderNumber: true, paymentMethod: true, paymentStatus: true, status: true, recipientName: true, phone: true,
          addressLine: true, addressLine2: true, city: true, district: true, state: true, subtotal: true, shipping: true, discount: true,
          items: { select: { productId: true, productVariantId: true, quantity: true, unitPrice: true, vendorId: true, product: { select: { name: true, dropbazarLink: { include: { variants: true } } } } } }
        }
      }
    }
  });
}

/** Request body for POST /orders, or the reason it cannot be built. Pure apart from the location lookups. */
export async function buildDropbazarOrderBody(call: DropbazarCall, order: OrderForSupplier["order"]) {
  const lines = order.items.filter((item) => item.product.dropbazarLink);
  const cartItems: Array<Record<string, unknown>> = [];
  for (const item of lines) {
    const link = item.product.dropbazarLink!;
    const resellerPrice = Math.round(Number(item.unitPrice));
    const variant = item.productVariantId ? link.variants.find((entry) => entry.productVariantId === item.productVariantId) : null;
    if (link.variants.length && !variant) return { problem: `“${item.product.name}”: the chosen variant is no longer linked to the supplier.` } as const;
    const cost = variant?.costPrice ?? link.costPrice;
    if (resellerPrice < cost) return { problem: `“${item.product.name}” sells for ৳${resellerPrice}, below the supplier cost ৳${cost}.` } as const;
    cartItems.push({ product_id: link.supplierId, quantity: item.quantity, reseller_price: resellerPrice, ...(variant ? { variant: { [variant.unit.toLowerCase()]: variant.attribute } } : {}) });
  }
  if (!cartItems.length) return { problem: "No DropBazar products in this order." } as const;

  const phone = localBdPhone(order.phone);
  if (!phone) return { problem: `Phone number ${order.phone} is not a Bangladeshi mobile number.` } as const;
  const district = matchPlace(await dropbazarDistricts(call), [order.district, order.city, order.state]);
  if (!district) return { problem: `District “${order.district ?? order.city}” was not found in DropBazar's district list.` } as const;
  const thanas = await dropbazarThanas(call, district.id);
  const thana = matchPlace(thanas, [order.city, order.addressLine2, order.addressLine])
    ?? thanas.find((place) => place.names.some((name) => /sadar|সদর/i.test(name)))
    ?? (thanas.length === 1 ? thanas[0] : null);
  if (!thana) return { problem: `Thana for “${order.city}” (${district.names[0]}) was not found in DropBazar's list.` } as const;

  // Delivery charge and discount: the order's full amounts when every item is a DropBazar item,
  // otherwise the DropBazar items' share of the subtotal.
  const supplierSubtotal = lines.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0);
  const share = lines.length === order.items.length || Number(order.subtotal) <= 0 ? 1 : supplierSubtotal / Number(order.subtotal);
  const shippingCharge = Math.round(Number(order.shipping) * share);
  const discount = Math.round(Number(order.discount) * share);
  return {
    body: {
      external_order_id: order.orderNumber,
      shipping_name: order.recipientName.slice(0, 100),
      shipping_phone: phone,
      shipping_address: [order.addressLine, order.addressLine2, order.city, order.district].filter(Boolean).join(", ").slice(0, 300),
      district_id: district.id,
      thana_id: thana.id,
      shipping_charge: shippingCharge,
      adv_charge: 0,
      discount_amount: discount,
      reseller_note: `GramerBazaar order ${order.orderNumber}`,
      cart_items: cartItems
    }
  } as const;
}

async function attention(db: PrismaClient, rowId: string, reason: string) {
  await db.dropbazarOrder.update({ where: { id: rowId }, data: { status: "NEEDS_ATTENTION", attentionReason: reason.slice(0, 500) } });
  await dropbazarLog("WARN", `Order needs attention: ${reason}`);
  return { status: "NEEDS_ATTENTION" as const, reason };
}

/** Sends a queued order to DropBazar. Safe to retry: external_order_id + Idempotency-Key prevent duplicates. */
export async function forwardDropbazarOrder(deps: DropbazarOrderDeps, rowId: string) {
  const row = await loadOrder(deps.db, rowId);
  if (!row) return { status: "MISSING" as const };
  if (row.supplierOrderId) return { status: row.status };
  if (!isDropbazarForwardable(row.order)) {
    await deps.db.dropbazarOrder.update({ where: { id: rowId }, data: { status: "CANCELLED", attentionReason: "Customer order was cancelled or is no longer cash on delivery; nothing was sent." } });
    return { status: "CANCELLED" as const };
  }
  let built;
  try {
    built = await buildDropbazarOrderBody(deps.call, row.order);
  } catch (error) {
    return retryLater(deps.db, row, error);
  }
  if ("problem" in built) return attention(deps.db, rowId, built.problem!);
  try {
    const created = await deps.call<Record<string, unknown>>("/orders", { method: "POST", body: built.body, idempotencyKey: `gramerbazaar-${row.order.orderNumber}` });
    const supplierOrderId = Number(created.id);
    await deps.db.dropbazarOrder.update({
      where: { id: rowId },
      data: {
        status: "SENT", supplierOrderId: Number.isInteger(supplierOrderId) && supplierOrderId > 0 ? supplierOrderId : null,
        supplierNumber: typeof created.order_number === "string" ? created.order_number : null,
        supplierStatus: typeof created.status === "string" ? created.status : null,
        orderProcess: typeof created.order_process === "string" ? created.order_process : null,
        paymentStatus: typeof created.payment_status === "string" ? created.payment_status : null,
        codAmount: Number.isFinite(Number(created.cod_amount)) ? Math.round(Number(created.cod_amount)) : null,
        sentAt: new Date(), attempts: { increment: 1 }, lastError: null, attentionReason: null
      }
    });
    await dropbazarLog("INFO", `Order ${row.order.orderNumber} sent to DropBazar as ${String(created.order_number ?? created.id)}${created.duplicate ? " (already existed)" : ""}.`);
    return { status: "SENT" as const, supplierOrderId };
  } catch (error) {
    if (error instanceof DropbazarApiError && (error.status === 422 || error.status === 404 || error.status === 403)) return attention(deps.db, rowId, `DropBazar refused the order: ${error.message}`);
    return retryLater(deps.db, row, error);
  }
}

async function retryLater(db: PrismaClient, row: { id: string; attempts: number; order: { orderNumber: string } }, error: unknown) {
  const message = error instanceof Error ? error.message : "unexpected error";
  if (row.attempts + 1 >= MAX_ATTEMPTS) return attention(db, row.id, `Sending failed ${MAX_ATTEMPTS} times: ${message}`);
  await db.dropbazarOrder.update({ where: { id: row.id }, data: { attempts: { increment: 1 }, lastError: message.slice(0, 500) } });
  await dropbazarLog("ERROR", `Order ${row.order.orderNumber} not sent yet (will retry): ${message}`);
  return { status: "QUEUED" as const, error: message };
}

/** DropBazar public status → our supplier-order status. */
export function mapDropbazarStatus(status: string | null | undefined, process?: string | null): DropbazarOrderStatus | null {
  switch ((status ?? "").toLowerCase()) {
    case "placed": return "SENT";
    case "processing": return "PROCESSING";
    case "shipped": return "SHIPPED";
    case "delivered": return "DELIVERED";
    case "returned": return "RETURNED";
    case "cancelled": case "refunded": return "CANCELLED";
    default:
      if (process && /deliver/i.test(process)) return "DELIVERED";
      if (process && /courier_pending/i.test(process)) return "SHIPPED";
      return null;
  }
}

export type DropbazarOrderUpdate = {
  id?: unknown; order_number?: unknown; external_order_id?: unknown; status?: unknown; order_process?: unknown; payment_status?: unknown; cod_amount?: unknown;
  courier?: { name?: unknown; consignment_id?: unknown; tracking_code?: unknown } | null;
};

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : typeof value === "number" ? String(value) : null);

/** Applies a DropBazar order snapshot (webhook data or GET /orders/{id}) to GramerBazaar. */
export async function applyDropbazarStatus(deps: DropbazarOrderDeps, data: DropbazarOrderUpdate) {
  const supplierOrderId = Number(data.id);
  const external = text(data.external_order_id);
  const row = await deps.db.dropbazarOrder.findFirst({
    where: { OR: [...(Number.isInteger(supplierOrderId) && supplierOrderId > 0 ? [{ supplierOrderId }] : []), ...(external ? [{ order: { orderNumber: external } }] : [])] },
    include: { order: { select: { id: true, orderNumber: true, status: true, items: { where: { product: { dropbazarLink: { isNot: null } } }, select: { vendorId: true } } } } }
  });
  if (!row) return { matched: false as const };
  const status = mapDropbazarStatus(text(data.status), text(data.order_process)) ?? row.status;
  const courier = data.courier ?? {};
  const trackingCode = text(courier.tracking_code) ?? row.trackingCode;
  const consignmentId = text(courier.consignment_id) ?? row.consignmentId;
  const courierName = text(courier.name) ?? row.courierName;
  const update = {
    status: status === "CANCELLED" && !["CANCELLED", "REFUNDED"].includes(row.order.status) ? "NEEDS_ATTENTION" as const : status,
    attentionReason: status === "CANCELLED" && !["CANCELLED", "REFUNDED"].includes(row.order.status) ? "DropBazar cancelled this order. Contact the customer and cancel or refund it on GramerBazaar." : status === "RETURNED" ? "Returned by the courier. Check the customer order." : row.attentionReason,
    supplierOrderId: row.supplierOrderId ?? (Number.isInteger(supplierOrderId) && supplierOrderId > 0 ? supplierOrderId : null),
    supplierNumber: text(data.order_number) ?? row.supplierNumber,
    supplierStatus: text(data.status) ?? row.supplierStatus,
    orderProcess: text(data.order_process) ?? row.orderProcess,
    paymentStatus: text(data.payment_status) ?? row.paymentStatus,
    codAmount: Number.isFinite(Number(data.cod_amount)) ? Math.round(Number(data.cod_amount)) : row.codAmount,
    courierName, trackingCode, consignmentId, lastSyncedAt: new Date()
  };
  await deps.db.dropbazarOrder.update({ where: { id: row.id }, data: update });
  // Shipped / delivered → the normal GramerBazaar shipment (customer tracking page, emails, return window).
  if (status === "SHIPPED" || status === "DELIVERED") {
    const { applyCjTracking } = await import("@/lib/cj/tracking");
    for (const vendorId of [...new Set(row.order.items.map((item) => item.vendorId).filter((id): id is string => Boolean(id)))]) {
      await applyCjTracking(deps.db, {
        orderId: row.order.id, vendorId, cjStatus: status, trackNumber: trackingCode ?? consignmentId, trackingProvider: courierName, logisticName: courierName
      }, deps.tracking ?? {}, async () => undefined).catch((error: unknown) => dropbazarLog("ERROR", `Tracking update failed for ${row.order.orderNumber}: ${error instanceof Error ? error.message : "error"}`));
    }
  }
  return { matched: true as const, status: update.status };
}

/** Polls one sent order (GET /orders/{id}). */
export async function syncDropbazarOrder(deps: DropbazarOrderDeps, rowId: string) {
  const row = await deps.db.dropbazarOrder.findUnique({ where: { id: rowId }, select: { supplierOrderId: true } });
  if (!row?.supplierOrderId) return { matched: false as const };
  const data = await deps.call<DropbazarOrderUpdate>(`/orders/${row.supplierOrderId}`);
  return applyDropbazarStatus(deps, { ...data, id: data.id ?? row.supplierOrderId });
}

export async function openDropbazarOrderIds(db: PrismaClient) {
  const rows = await db.dropbazarOrder.findMany({ where: { status: { in: OPEN }, updatedAt: { gte: new Date(Date.now() - 45 * 86_400_000) } }, select: { id: true }, take: 100 });
  return rows.map((row) => row.id);
}
