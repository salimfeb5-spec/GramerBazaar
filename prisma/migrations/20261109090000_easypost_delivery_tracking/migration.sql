-- AlterEnum
ALTER TYPE "ShipmentStatus" ADD VALUE 'LABEL_CREATED';
ALTER TYPE "ShipmentStatus" ADD VALUE 'IN_TRANSIT';
ALTER TYPE "ShipmentStatus" ADD VALUE 'OUT_FOR_DELIVERY';
ALTER TYPE "ShipmentStatus" ADD VALUE 'FAILED_ATTEMPT';
ALTER TYPE "ShipmentStatus" ADD VALUE 'AVAILABLE_FOR_PICKUP';
ALTER TYPE "ShipmentStatus" ADD VALUE 'EXCEPTION';
ALTER TYPE "ShipmentStatus" ADD VALUE 'RETURNED';
ALTER TYPE "ShipmentStatus" ADD VALUE 'EXPIRED';

-- AlterTable
ALTER TABLE "Shipment"
    ADD COLUMN "easypostTrackerId" TEXT,
    ADD COLUMN "easypostCarrier" TEXT,
    ADD COLUMN "easypostStatus" TEXT,
    ADD COLUMN "easypostSyncStatus" TEXT NOT NULL DEFAULT 'NOT_STARTED',
    ADD COLUMN "estimatedDeliveryAt" TIMESTAMP(3),
    ADD COLUMN "lastTrackedAt" TIMESTAMP(3),
    ADD COLUMN "deliveryProof" JSONB;

-- CreateTable
CREATE TABLE "ShipmentTrackingEvent" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "message" TEXT,
    "location" TEXT,
    "checkpointAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentTrackingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_easypostTrackerId_key" ON "Shipment"("easypostTrackerId");
CREATE INDEX "Shipment_status_lastTrackedAt_idx" ON "Shipment"("status", "lastTrackedAt");
CREATE UNIQUE INDEX "ShipmentTrackingEvent_shipmentId_eventKey_key" ON "ShipmentTrackingEvent"("shipmentId", "eventKey");
CREATE INDEX "ShipmentTrackingEvent_shipmentId_checkpointAt_idx" ON "ShipmentTrackingEvent"("shipmentId", "checkpointAt");

-- AddForeignKey
ALTER TABLE "ShipmentTrackingEvent" ADD CONSTRAINT "ShipmentTrackingEvent_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
