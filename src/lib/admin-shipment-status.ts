export const adminShipmentStatuses = [
  "PENDING",
  "LABEL_CREATED",
  "SHIPPED",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "EXCEPTION",
  "RETURNED",
  "CANCELLED"
] as const;

export const adminShipmentStatusLabels: Record<typeof adminShipmentStatuses[number], string> = {
  PENDING: "Pending",
  LABEL_CREATED: "Label Created",
  SHIPPED: "Picked Up",
  IN_TRANSIT: "In Transit",
  OUT_FOR_DELIVERY: "Out For Delivery",
  DELIVERED: "Delivered",
  EXCEPTION: "Exception",
  RETURNED: "Returned",
  CANCELLED: "Cancelled"
};
