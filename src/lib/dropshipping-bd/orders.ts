/**
 * GramerBazaar order → Dropshipping.com.bd order, then status and tracking.
 *
 *   Master Admin clicks "Send to supplier" ──► sendDsbdOrder ──► POST /api/reseller/order/store
 *   hourly sync ──► GET /api/reseller/order/status?invoice_no=<supplier order ids> ──► shipment + order status
 *
 * Nothing is sent automatically: automatic fulfillment stays off until the owner approves it.
 * The supplier has no idempotency key, so one DropshippingBdOrder row per order (unique orderId) is
 * claimed before the request. A network/server error after sending leaves the row NEEDS_ATTENTION
 * ("outcome unknown") and it is never resent automatically; only a clear refusal (no order created)
 * makes it FAILED and safe to send again.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { CjTrackingEffects } from "@/lib/cj/tracking";
import { DsbdApiError, dsbdCredentials, type DsbdCall } from "@/lib/dropshipping-bd/client";
import type { DsbdCity } from "@/lib/dropshipping-bd/catalog";
import { dsbdMinimumPrice } from "@/lib/dropshipping-bd/pricing";

export type DsbdOrderDeps = { db: PrismaClient; call: DsbdCall; tracking?: CjTrackingEffects; env?: Record<string, string | undefined> };

/** Supplier orders still moving (polled hourly). */
export const DSBD_OPEN_STATUSES = ["SENT", "PENDING_REVIEW", "PACKAGING", "SHIPPED"];

export class DsbdOrderError extends Error {
  constructor(message: string) { super(message); this.name = "DsbdOrderError"; }
}

/** 01XXXXXXXXX (the supplier requires the 11-digit local mobile number). */
export function dsbdLocalPhone(value: string) {
  const digits = value.replace(/\D/g, "").replace(/^0088/, "").replace(/^88(?=01)/, "");
  return /^01[3-9]\d{8}$/.test(digits) ? digits : null;
}

const norm = (value: string | null | undefined) => (value ?? "").toLowerCase().replace(/\b(district|zila|zilla|city|sadar)\b|জেলা|সদর/g, "").replace(/[^a-z0-9ঀ-৿]+/g, "");

/** Best guess for the supplier city and area from the order address (the admin can change it). */
export function guessDsbdCity(cities: DsbdCity[], order: { district?: string | null; city?: string | null; state?: string | null; addressLine2?: string | null }) {
  const candidates = [order.district, order.city, order.state].map(norm).filter(Boolean);
  const city = cities.find((entry) => candidates.includes(norm(entry.name))) ?? cities.find((entry) => candidates.some((candidate) => norm(entry.name).includes(candidate) || candidate.includes(norm(entry.name))));
  if (!city) return { cityId: null, subCityId: null };
  const areas = [order.city, order.addressLine2].map(norm).filter(Boolean);
  const sub = city.subCities.find((entry) => areas.includes(norm(entry.name))) ?? city.subCities.find((entry) => /sadar|সদর/i.test(entry.name)) ?? (city.subCities.length === 1 ? city.subCities[0] : null);
  return { cityId: city.cityId, subCityId: sub?.subCityId ?? null };
}

async function loadOrder(db: PrismaClient, orderId: string) {
  return db.order.findUnique({
    where: { id: orderId },
    select: {
      id: true, orderNumber: true, paymentMethod: true, paymentStatus: true, status: true, recipientName: true, phone: true,
      addressLine: true, addressLine2: true, city: true, district: true, state: true, shipping: true, discount: true, total: true,
      dropshippingBdOrder: true,
      items: { select: { productVariantId: true, quantity: true, unitPrice: true, vendorId: true, product: { select: { name: true, dropshippingBdLink: { include: { variants: true } } } } } }
    }
  });
}
type LoadedOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

/** Request body for POST /api/reseller/order/store, or the reason it cannot be sent. Pure. */
export function buildDsbdOrderBody(order: LoadedOrder, input: { cityId: number; subCityId: number; cities: DsbdCity[]; resellerId: number; env?: Record<string, string | undefined> }) {
  const env = input.env ?? process.env;
  if (["CANCELLED", "REFUNDED"].includes(order.status)) return { problem: "This order is cancelled or refunded." } as const;
  if (!order.items.length || order.items.some((item) => !item.product.dropshippingBdLink)) return { problem: "Every item in the order must be a Dropshipping.com.bd product. Mixed orders are placed by hand." } as const;
  const city = input.cities.find((entry) => entry.cityId === input.cityId);
  if (!city) return { problem: "Choose the delivery city from the supplier's list." } as const;
  if (!city.subCities.some((entry) => entry.subCityId === input.subCityId)) return { problem: "Choose the delivery area (thana) from the supplier's list." } as const;
  const phone = dsbdLocalPhone(order.phone);
  if (!phone) return { problem: `Phone number ${order.phone} is not an 11-digit Bangladeshi mobile number.` } as const;

  const items: Array<Record<string, unknown>> = [];
  let itemsTotal = 0;
  for (const item of order.items) {
    const link = item.product.dropshippingBdLink!;
    const price = Math.round(Number(item.unitPrice));
    const minimum = dsbdMinimumPrice(link.costPrice);
    if (price < minimum) return { problem: `“${item.product.name}” sells for ৳${price}; the supplier needs at least ৳${minimum} (cost + 10%), otherwise the order is held for review.` } as const;
    const variant = item.productVariantId ? link.variants.find((entry) => entry.productVariantId === item.productVariantId) : null;
    if (link.variants.length && !variant) return { problem: `“${item.product.name}”: the chosen variant is not linked to the supplier.` } as const;
    items.push({ product_code: link.productCode, quantity: item.quantity, price, ...(variant ? { variant_id: variant.supplierVariantId } : {}) });
    itemsTotal += price * item.quantity;
  }
  const shipping = Math.round(Number(order.shipping));
  const discount = Math.round(Number(order.discount));
  // The supplier checks: total = Σ(price × quantity) + shipping_cost − discount.
  const total = itemsTotal + shipping - discount;
  const prepaid = order.paymentStatus === "PAID" && order.paymentMethod !== "CASH_ON_DELIVERY";
  if (!prepaid && !(order.paymentMethod === "CASH_ON_DELIVERY" && order.paymentStatus === "PENDING")) return { problem: "Only cash-on-delivery orders (not yet paid) or orders already paid online can be sent." } as const;
  const address = [order.addressLine, order.addressLine2, order.city, order.district].filter(Boolean).join(", ").slice(0, 300);
  return {
    total,
    body: {
      orders: [{
        reseller_id: input.resellerId,
        invoice_no: order.orderNumber,
        customer_phone: phone,
        customer: { customer_name: order.recipientName.slice(0, 100), customer_address: address },
        city_id: input.cityId,
        sub_city_id: input.subCityId,
        shipping_cost: shipping,
        regular_shipping_cost: city.deliveryCharge,
        total,
        discount,
        // Cash on delivery: the courier collects the total. Paid online: nothing to collect.
        paid: prepaid ? total : 0,
        note: `GramerBazaar order ${order.orderNumber}`,
        is_exchanged: 0,
        reseller: {
          reseller_name: env.DROPSHIPPING_BD_SENDER_NAME?.trim() || "GramerBazaar",
          reseller_phone: env.DROPSHIPPING_BD_SENDER_PHONE?.trim() || "",
          reseller_address: env.DROPSHIPPING_BD_SENDER_ADDRESS?.trim() || "",
          reseller_logo: env.DROPSHIPPING_BD_SENDER_LOGO_URL?.trim() || ""
        },
        order_items: items
      }]
    }
  } as const;
}

/** Sends one order. Master Admin only (checked by the route). Never sends the same order twice. */
export async function sendDsbdOrder(deps: DsbdOrderDeps, input: { orderId: string; cityId: number; subCityId: number; cities: DsbdCity[]; actorId: string }) {
  const { db } = deps;
  const order = await loadOrder(db, input.orderId);
  if (!order) throw new DsbdOrderError("Order not found.");
  const existing = order.dropshippingBdOrder;
  if (existing && existing.status !== "FAILED") throw new DsbdOrderError(existing.status === "NEEDS_ATTENTION" ? `Not sent again: ${existing.attentionReason ?? "check the supplier panel first."}` : `Already sent to the supplier (${existing.supplierOrderId ?? existing.status}).`);
  const credentials = dsbdCredentials(deps.env);
  if (!credentials.resellerId) throw new DsbdOrderError("DROPSHIPPING_BD_RESELLER_ID is not set.");
  const built = buildDsbdOrderBody(order, { ...input, resellerId: credentials.resellerId, env: deps.env });
  if ("problem" in built) throw new DsbdOrderError(built.problem!);

  // Claim: a new row, or a FAILED row moved back to SENDING. A second click loses the race and stops here.
  const claim = { status: "SENDING", cityId: input.cityId, subCityId: input.subCityId, totalSent: built.total, sentById: input.actorId, lastError: null, attentionReason: null };
  const claimed = existing
    ? (await db.dropshippingBdOrder.updateMany({ where: { id: existing.id, status: "FAILED" }, data: claim })).count === 1
    : (await db.dropshippingBdOrder.createMany({ data: [{ orderId: order.id, ...claim }], skipDuplicates: true })).count === 1;
  if (!claimed) throw new DsbdOrderError("This order is already being sent.");

  try {
    const response = await deps.call("/api/reseller/order/store", { method: "POST", body: built.body, withSecret: false });
    const first = Array.isArray(response.data) ? (response.data[0] as Record<string, unknown> | undefined) : undefined;
    const supplierOrderId = typeof first?.order_id === "string" || typeof first?.order_id === "number" ? String(first.order_id) : null;
    const supplierStatus = typeof first?.status === "string" ? first.status : null;
    const review = typeof first?.review === "string" ? first.review : null;
    if (!supplierOrderId) {
      await db.dropshippingBdOrder.update({ where: { orderId: order.id }, data: { status: "NEEDS_ATTENTION", attentionReason: "The supplier answered without an order ID. Check the supplier panel before doing anything else.", sentAt: new Date() } });
      return { status: "NEEDS_ATTENTION" as const, supplierOrderId: null };
    }
    const status = supplierStatus === "pending_review" ? "PENDING_REVIEW" : "SENT";
    await db.dropshippingBdOrder.update({ where: { orderId: order.id }, data: { status, supplierOrderId, supplierStatus, review, sentAt: new Date(), lastSyncedAt: new Date() } });
    return { status, supplierOrderId, review };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error.";
    if (error instanceof DsbdApiError && !error.outcomeUnknown) {
      // The supplier refused: no order was created, so sending again is safe.
      await db.dropshippingBdOrder.update({ where: { orderId: order.id }, data: { status: "FAILED", lastError: message.slice(0, 500) } });
      throw new DsbdOrderError(`The supplier refused the order: ${message}`);
    }
    await db.dropshippingBdOrder.update({ where: { orderId: order.id }, data: { status: "NEEDS_ATTENTION", lastError: message.slice(0, 500), attentionReason: "No clear answer from the supplier: the order may or may not have been created. Check the supplier panel, then record the supplier order ID or mark it as not sent." } });
    throw new DsbdOrderError(`No clear answer from the supplier (${message}). Not resent: check the supplier panel first.`);
  }
}

/**
 * After checking the supplier panel for an order in NEEDS_ATTENTION:
 * a supplier order ID records it as sent; none marks it FAILED so it can be sent again.
 */
export async function resolveDsbdOrder(db: PrismaClient, orderId: string, supplierOrderId: string | null) {
  const row = await db.dropshippingBdOrder.findUnique({ where: { orderId } });
  if (!row) throw new DsbdOrderError("This order was never sent to the supplier.");
  if (row.status !== "NEEDS_ATTENTION" && row.status !== "SENDING") throw new DsbdOrderError("Only orders that need attention can be resolved.");
  const id = supplierOrderId?.trim();
  if (id && !/^[A-Za-z0-9-]{2,40}$/.test(id)) throw new DsbdOrderError("Enter the supplier order ID exactly as shown (for example M74560).");
  await db.dropshippingBdOrder.update({ where: { orderId }, data: id ? { status: "SENT", supplierOrderId: id, attentionReason: null } : { status: "FAILED", attentionReason: null, lastError: "Marked as not sent after checking the supplier panel." } });
  return { status: id ? "SENT" : "FAILED" };
}

/** Supplier status_code → our supplier-order status. */
export function mapDsbdStatus(code: number | null, review?: string | null) {
  switch (code) {
    case 1: case 2: return review ? "PENDING_REVIEW" : "SENT";
    case 3: return "SENT";
    case 8: return "PACKAGING";
    case 4: return "SHIPPED";
    case 5: return "DELIVERED";
    case 6: return "CANCELLED";
    case 7: case 9: return "RETURNED";
    default: return null;
  }
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : typeof value === "number" ? String(value) : null);
const date = (value: unknown) => { const raw = text(value); if (!raw) return null; const parsed = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw.replace(" ", "T")}+06:00`); return Number.isNaN(parsed.getTime()) ? null : parsed; };

/** Applies one status record (GET /api/reseller/order/status data[] entry). */
export async function applyDsbdOrderStatus(deps: Pick<DsbdOrderDeps, "db" | "tracking">, data: Record<string, unknown>) {
  const supplierOrderId = text(data.invoice_no);
  if (!supplierOrderId) return { matched: false as const };
  const row = await deps.db.dropshippingBdOrder.findUnique({
    where: { supplierOrderId },
    include: { order: { select: { id: true, orderNumber: true, status: true, items: { where: { product: { dropshippingBdLink: { isNot: null } } }, select: { vendorId: true } } } } }
  });
  if (!row) return { matched: false as const };
  const code = Number.isFinite(Number(data.status_code)) ? Number(data.status_code) : null;
  const review = text(data.review);
  const mapped = mapDsbdStatus(code, review) ?? row.status;
  const orderClosed = ["CANCELLED", "REFUNDED"].includes(row.order.status);
  const attention = mapped === "CANCELLED" && !orderClosed ? "The supplier cancelled this order. Contact the customer and cancel or refund it on GramerBazaar."
    : mapped === "RETURNED" ? "Returned by the courier. Check the customer order."
      : mapped === "PENDING_REVIEW" && review ? `Held for review by the supplier: ${review}` : null;
  const status = mapped === "CANCELLED" && !orderClosed ? "NEEDS_ATTENTION" : mapped === "RETURNED" ? "NEEDS_ATTENTION" : mapped;
  const courier = text(data.courier) ?? row.courier;
  const trackingId = text(data.tracking_id) ?? row.trackingId;
  const trackingUrl = (() => { const value = text(data.memo_no); return value && /^https:\/\//i.test(value) ? value : row.trackingUrl; })();
  const update: Prisma.DropshippingBdOrderUpdateInput = {
    status, supplierStatus: text(data.status) ?? row.supplierStatus, supplierStatusCode: code ?? row.supplierStatusCode, review: review ?? row.review,
    courier, trackingId, trackingUrl, attentionReason: attention ?? (status === row.status ? row.attentionReason : null), lastSyncedAt: new Date()
  };
  await deps.db.dropshippingBdOrder.update({ where: { id: row.id }, data: update });
  // Shipped / delivered → the normal GramerBazaar shipment (customer tracking page, emails, order status).
  if (mapped === "SHIPPED" || mapped === "DELIVERED") {
    const { applyCjTracking } = await import("@/lib/cj/tracking");
    for (const vendorId of [...new Set(row.order.items.map((item) => item.vendorId).filter((id): id is string => Boolean(id)))]) {
      await applyCjTracking(deps.db, {
        orderId: row.order.id, vendorId, cjStatus: mapped, trackNumber: trackingId, trackingProvider: courier, logisticName: courier, deliveredAt: mapped === "DELIVERED" ? date(data.delivered_at) : null
      }, deps.tracking ?? {}, async () => undefined).catch((error: unknown) => console.error(`[dropshipping-bd] tracking update failed for ${row.order.orderNumber}: ${error instanceof Error ? error.message : "error"}`));
    }
  }
  return { matched: true as const, status };
}

/** Polls open supplier orders, 50 per call, at most maxCalls calls. */
export async function syncDsbdOrders(deps: DsbdOrderDeps, maxCalls: number, now = new Date()) {
  const rows = await deps.db.dropshippingBdOrder.findMany({
    where: { status: { in: DSBD_OPEN_STATUSES }, supplierOrderId: { not: null }, createdAt: { gte: new Date(now.getTime() - 60 * 86_400_000) } },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } }, select: { supplierOrderId: true }, take: 50 * Math.max(0, maxCalls)
  });
  const ids = rows.map((row) => row.supplierOrderId!).filter(Boolean);
  let calls = 0; let updated = 0;
  for (let index = 0; index < ids.length; index += 50) {
    const response = await deps.call("/api/reseller/order/status", { query: { invoice_no: ids.slice(index, index + 50).join(",") } });
    calls += 1;
    for (const entry of Array.isArray(response.data) ? response.data : []) {
      if (entry && typeof entry === "object" && (await applyDsbdOrderStatus(deps, entry as Record<string, unknown>)).matched) updated += 1;
    }
  }
  await deps.db.dropshippingBdSettings.update({ where: { id: "default" }, data: { lastOrderSyncAt: now } }).catch(() => undefined);
  return { calls, checked: ids.length, updated };
}
