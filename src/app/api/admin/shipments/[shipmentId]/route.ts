import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { adminShipmentStatuses, adminShipmentStatusLabels } from "@/lib/admin-shipment-status";
import { prisma } from "@/lib/prisma";
import { startReturnWindowWhenAllShipmentsDelivered } from "@/lib/shipment-delivery-workflow";
import { isAdminRole } from "@/lib/admin-roles";

const shipmentStatusSchema = z.object({
  status: z.enum(adminShipmentStatuses),
  reason: z.string().trim().min(5).max(1000)
});

export async function PATCH(request: Request, { params }: { params: Promise<{ shipmentId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-shipment-status-update", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) {
    return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  }
  const parsed = shipmentStatusSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Choose a shipment status and provide a reason of at least five characters." }, { status: 400 });
  }
  const { shipmentId } = await params;
  const now = new Date();

  try {
    const result = await prisma.$transaction(async (transaction) => {
      const shipment = await transaction.shipment.findUnique({
        where: { id: shipmentId },
        select: { id: true, orderId: true, status: true, deliveredAt: true }
      });
      if (!shipment) throw new Error("Shipment not found.");
      if (shipment.status === parsed.data.status) {
        throw new Error("Shipment already has that status.");
      }

      const changed = await transaction.shipment.updateMany({
        where: { id: shipment.id, status: shipment.status },
        data: {
          status: parsed.data.status,
          ...(parsed.data.status === "DELIVERED" && !shipment.deliveredAt ? { deliveredAt: now } : {})
        }
      });
      if (changed.count !== 1) throw new Error("Shipment status changed before the override could be saved.");

      const audit = await transaction.shipmentStatusAudit.create({
        data: {
          shipmentId,
          actorId: session.user.id,
          oldStatus: shipment.status,
          newStatus: parsed.data.status,
          reason: parsed.data.reason
        }
      });
      await transaction.shipmentTrackingEvent.create({
        data: {
          shipmentId,
          eventKey: `admin-${audit.id}`,
          status: adminShipmentStatusLabels[parsed.data.status],
          message: "Shipment status updated by marketplace support.",
          checkpointAt: now
        }
      });

      const returnWindowStarted = parsed.data.status === "DELIVERED"
        ? await startReturnWindowWhenAllShipmentsDelivered(transaction, shipment.orderId, "admin")
        : false;
      return { status: parsed.data.status, returnWindowStarted };
    }, { isolationLevel: "Serializable" });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof Error && error.message === "Shipment not found.") {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof Error && (
      error.message === "Shipment already has that status." ||
      error.message === "Shipment status changed before the override could be saved."
    )) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("Admin shipment status override failed.", error);
    return NextResponse.json({ error: "We could not update that shipment." }, { status: 500 });
  }
}
