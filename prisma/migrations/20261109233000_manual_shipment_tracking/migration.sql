ALTER TYPE "ShipmentStatus" ADD VALUE 'TRACKING_UNAVAILABLE';

ALTER TABLE "Shipment"
    ADD COLUMN "courierName" TEXT,
    ADD COLUMN "shippingNotes" TEXT;

ALTER TABLE "VendorPayoutAttempt" ADD COLUMN "approvedByUserId" TEXT;
