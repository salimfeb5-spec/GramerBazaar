CREATE TABLE "ShipmentStatusAudit" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "oldStatus" TEXT NOT NULL,
    "newStatus" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentStatusAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ShipmentStatusAudit_shipmentId_createdAt_idx" ON "ShipmentStatusAudit"("shipmentId", "createdAt");
CREATE INDEX "ShipmentStatusAudit_actorId_createdAt_idx" ON "ShipmentStatusAudit"("actorId", "createdAt");

ALTER TABLE "ShipmentStatusAudit" ADD CONSTRAINT "ShipmentStatusAudit_shipmentId_fkey"
    FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShipmentStatusAudit" ADD CONSTRAINT "ShipmentStatusAudit_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
