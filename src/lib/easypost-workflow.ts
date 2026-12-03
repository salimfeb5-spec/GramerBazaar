import { Prisma } from "@prisma/client";
import { easyPostEventKey, getEasyPostTracker, normalizeEasyPostStatus, type EasyPostTracker, type EasyPostTrackingDetail } from "@/lib/easypost";
import { prisma } from "@/lib/prisma";
import { startReturnWindowWhenAllShipmentsDelivered } from "@/lib/shipment-delivery-workflow";

function parseDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function trackerLocation(detail: EasyPostTrackingDetail) {
  const location = detail.tracking_location;
  return location
    ? [location.city, location.state, location.zip, location.country].filter(Boolean).join(", ") || null
    : null;
}

export async function applyEasyPostTracker(tracker: EasyPostTracker) {
  if (!tracker.id || !tracker.tracking_code) {
    throw new Error("EasyPost tracker is missing its identifier or tracking code.");
  }
  const shipment = await prisma.shipment.findFirst({
    where: { easypostTrackerId: tracker.id },
    select: { id: true, orderId: true, status: true, deliveredAt: true }
  });
  if (!shipment) return { matched: false, delivered: false, addedEvents: 0 };

  const status = normalizeEasyPostStatus(tracker.status, tracker.status_detail);
  const details = tracker.tracking_details ?? [];
  const deliveredDetail = [...details].reverse().find((detail) => detail.status?.toLowerCase() === "delivered");
  const deliveredAt = status === "DELIVERED"
    ? parseDate(deliveredDetail?.datetime) ?? parseDate(tracker.updated_at) ?? new Date()
    : null;
  const estimatedDeliveryAt = parseDate(tracker.carrier_detail?.est_delivery_date_local) ??
    parseDate(tracker.carrier_detail?.guaranteed_delivery_date);

  const result = await prisma.$transaction(async (transaction) => {
    const createdEvents = details.length
      ? await transaction.shipmentTrackingEvent.createMany({
        data: details.map((detail) => ({
          shipmentId: shipment.id,
          eventKey: easyPostEventKey(tracker.id, detail),
          status: detail.status_detail ?? detail.status ?? "unknown",
          message: detail.message ?? detail.description ?? null,
          location: trackerLocation(detail),
          checkpointAt: parseDate(detail.datetime)
        })),
        skipDuplicates: true
      })
      : { count: 0 };

    const updateData: Prisma.ShipmentUpdateInput = {
      easypostCarrier: tracker.carrier ?? null,
      easypostStatus: tracker.status ?? null,
      easypostSyncStatus: "ACTIVE",
      lastTrackedAt: new Date(),
      ...(estimatedDeliveryAt ? { estimatedDeliveryAt } : {})
    };
    if (status === "DELIVERED") {
      updateData.status = "DELIVERED";
      if (!shipment.deliveredAt) updateData.deliveredAt = deliveredAt;
      const evidence = tracker.delivery_evidence;
      const proof: Prisma.InputJsonObject = {
        signedBy: tracker.signed_by ?? null,
        evidence: Array.isArray(evidence) ? evidence as Prisma.InputJsonArray : []
      };
      updateData.deliveryProof = proof;
    } else if (shipment.status !== "DELIVERED" && shipment.status !== "CANCELLED") {
      updateData.status = status;
    }
    await transaction.shipment.update({ where: { id: shipment.id }, data: updateData });

    if (status !== "DELIVERED") return { addedEvents: createdEvents.count, delivered: false };

    await startReturnWindowWhenAllShipmentsDelivered(transaction, shipment.orderId);
    return { addedEvents: createdEvents.count, delivered: true };
  }, { isolationLevel: "Serializable" });
  return { matched: true, ...result };
}

export async function syncStaleEasyPostTrackers() {
  const cutoff = new Date(Date.now() - 15 * 60 * 1000);
  const shipments = await prisma.shipment.findMany({
    where: {
      easypostTrackerId: { not: null },
      status: { notIn: ["DELIVERED", "RETURNED", "EXPIRED", "CANCELLED"] },
      OR: [{ lastTrackedAt: null }, { lastTrackedAt: { lte: cutoff } }]
    },
    select: { id: true, easypostTrackerId: true },
    take: 100,
    orderBy: { updatedAt: "asc" }
  });
  let synced = 0;
  let failed = 0;
  for (let index = 0; index < shipments.length; index += 10) {
    const batch = await Promise.all(shipments.slice(index, index + 10).map(async (shipment) => {
      if (!shipment.easypostTrackerId) return false;
      try {
        const tracker = await getEasyPostTracker(shipment.easypostTrackerId);
        const result = await applyEasyPostTracker(tracker);
        return result.matched;
      } catch (error) {
        console.error("EasyPost tracker synchronization failed.", {
          shipmentId: shipment.id,
          error: error instanceof Error ? error.message : "Unknown EasyPost error."
        });
        return null;
      }
    }));
    synced += batch.filter((result) => result === true).length;
    failed += batch.filter((result) => result === null).length;
  }
  return { checked: shipments.length, synced, failed };
}
