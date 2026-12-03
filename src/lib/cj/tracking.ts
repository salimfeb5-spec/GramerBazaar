/**
 * CJ tracking → the existing GramerBazaar shipment pipeline.
 *
 * Writes the Official Store's Shipment row for the order (one per order + vendor, like every vendor),
 * so the customer order page, tracking panel, shipment emails, delivery workflow and return window
 * all work exactly as they do for local vendors.
 *
 * Customers see: "GramerBazaar Official Store", carrier USPS / UPS / FedEx / DHL / "Standard Shipping",
 * the tracking number, and the carrier's own tracking link. Never a CJ name, CJ link or CJ id.
 */
import type { Prisma, PrismaClient, ShipmentStatus } from "@prisma/client";
import { buildCarrierTrackingUrl } from "@/lib/carriers";
import { resolveCustomerCarrier, type CustomerCarrier } from "@/lib/cj/carriers";
import { cjLog } from "@/lib/cj/log";

export type CjTrackingInput = {
  orderId: string;
  vendorId: string;
  /** CJ order status: UNSHIPPED / SHIPPED / DELIVERED / CANCELLED ... */
  cjStatus: string | null;
  trackNumber?: string | null;
  trackingProvider?: string | null;
  logisticName?: string | null;
  lastMileCarrier?: string | null;
  lastTrackNumber?: string | null;
  deliveredAt?: Date | null;
};

export type CjTrackingEffects = {
  /** Sends the customer shipment email (existing template). */
  sendShipmentEmail?: (input: { orderId: string; orderNumber: string; userId: string; vendorName: string; carrier: string; trackingNumber: string; trackingUrl: string | null; status: string; headline: string; shouldSend: boolean }) => Promise<void>;
  /** Registers an EasyPost tracker for real carrier events; may throw "not configured". */
  registerCarrierTracker?: (input: { shipmentId: string; carrier: CustomerCarrier["carrier"]; trackingNumber: string }) => Promise<void>;
  /** Existing delivery workflow (starts the return window when every shipment is delivered). */
  startReturnWindow?: (tx: Prisma.TransactionClient, orderId: string) => Promise<unknown>;
};

export type CjTrackingResult = { changed: boolean; shipped: boolean; delivered: boolean; carrier: CustomerCarrier | null; shipmentId: string | null };

const FINAL: ShipmentStatus[] = ["DELIVERED", "CANCELLED", "RETURNED"];

export async function applyCjTracking(db: PrismaClient, input: CjTrackingInput, effects: CjTrackingEffects = {}, log: typeof cjLog = cjLog): Promise<CjTrackingResult> {
  const carrier = resolveCustomerCarrier(input);
  const delivered = input.cjStatus === "DELIVERED";
  if (!carrier && !delivered) return { changed: false, shipped: false, delivered: false, carrier: null, shipmentId: null };

  const order = await db.order.findUniqueOrThrow({ where: { id: input.orderId }, select: { id: true, orderNumber: true, userId: true, status: true } });
  const vendor = await db.vendor.findUniqueOrThrow({ where: { id: input.vendorId }, select: { name: true } });
  const existing = await db.shipment.findUnique({ where: { orderId_vendorId: { orderId: input.orderId, vendorId: input.vendorId } } });
  if (existing && FINAL.includes(existing.status)) return { changed: false, shipped: false, delivered: existing.status === "DELIVERED", carrier, shipmentId: existing.id };

  const trackingChanged = Boolean(carrier && (existing?.trackingNumber !== carrier.trackingNumber || existing?.carrier !== carrier.carrier));
  const firstShipped = Boolean(carrier && !existing?.shippedAt);
  const trackingUrl = carrier ? buildCarrierTrackingUrl(carrier.carrier, carrier.trackingNumber) : existing?.trackingUrl ?? null;
  const easypostManaged = Boolean(existing?.easypostTrackerId);
  const deliveredAt = input.deliveredAt ?? new Date();

  const outcome = await db.$transaction(async (tx) => {
    const data: Prisma.ShipmentUncheckedCreateInput = {
      orderId: input.orderId,
      vendorId: input.vendorId,
      carrier: carrier?.carrier ?? existing?.carrier ?? "OTHER",
      courierName: carrier?.label ?? existing?.courierName ?? "Standard Shipping",
      trackingNumber: carrier?.trackingNumber ?? existing?.trackingNumber ?? null,
      trackingUrl,
      status: delivered ? "DELIVERED" : existing && !["PENDING", "LABEL_CREATED"].includes(existing.status) ? existing.status : "SHIPPED",
      shippedAt: existing?.shippedAt ?? new Date(),
      ...(delivered ? { deliveredAt: existing?.deliveredAt ?? deliveredAt } : {})
    };
    // A shipment already followed by EasyPost keeps its EasyPost status, except a CJ "delivered".
    const update: Prisma.ShipmentUncheckedUpdateInput = easypostManaged && !delivered
      ? { lastTrackedAt: new Date() }
      : { carrier: data.carrier, courierName: data.courierName, trackingNumber: data.trackingNumber, trackingUrl: data.trackingUrl, status: data.status, shippedAt: data.shippedAt, ...(delivered ? { deliveredAt: data.deliveredAt } : {}), lastTrackedAt: new Date() };
    const shipment = await tx.shipment.upsert({ where: { orderId_vendorId: { orderId: input.orderId, vendorId: input.vendorId } }, create: data, update });
    await tx.order.updateMany({ where: { id: input.orderId, status: { in: ["PAID", "CONFIRMED", "PROCESSING", "PENDING"] } }, data: { status: "SHIPPED" } });
    if (firstShipped && carrier) {
      await tx.notification.createMany({
        data: [
          { userId: order.userId, orderId: order.id, href: `/orders/${order.id}`, type: "ORDER_SHIPPED", title: "Your order shipped", message: `${vendor.name} shipped part of order ${order.orderNumber}.` },
          { userId: order.userId, orderId: order.id, href: `/orders/${order.id}`, type: "TRACKING_ADDED", title: "Tracking number added", message: `${carrier.label} tracking ${carrier.trackingNumber} is available for order ${order.orderNumber}.` }
        ]
      });
    }
    let returnWindowStarted = false;
    if (delivered && existing?.status !== "DELIVERED" && effects.startReturnWindow) returnWindowStarted = Boolean(await effects.startReturnWindow(tx, input.orderId));
    return { shipment, returnWindowStarted };
  }, { isolationLevel: "Serializable" });

  if (carrier && trackingChanged && !easypostManaged && carrier.carrier !== "OTHER" && effects.registerCarrierTracker) {
    await effects.registerCarrierTracker({ shipmentId: outcome.shipment.id, carrier: carrier.carrier, trackingNumber: carrier.trackingNumber }).catch(async (error: unknown) => {
      await log("TRACKING", "WARN", `Carrier tracking registration skipped for order ${order.orderNumber}: ${error instanceof Error ? error.message : "error"}. CJ status updates continue.`, { ref: order.id });
    });
  }
  if (effects.sendShipmentEmail && carrier && (firstShipped || (delivered && existing?.status !== "DELIVERED"))) {
    await effects.sendShipmentEmail({
      orderId: order.id, orderNumber: order.orderNumber, userId: order.userId, vendorName: vendor.name,
      carrier: carrier.carrier === "OTHER" ? carrier.label : carrier.carrier, trackingNumber: carrier.trackingNumber, trackingUrl,
      status: delivered ? "DELIVERED" : "SHIPPED", headline: delivered ? "Your package was delivered" : "Tracking number added", shouldSend: true
    }).catch(async (error: unknown) => {
      await log("TRACKING", "WARN", `Shipment email for order ${order.orderNumber} failed: ${error instanceof Error ? error.message : "error"}.`, { ref: order.id });
    });
  }
  return { changed: trackingChanged || firstShipped || (delivered && existing?.status !== "DELIVERED"), shipped: firstShipped, delivered, carrier, shipmentId: outcome.shipment.id };
}
