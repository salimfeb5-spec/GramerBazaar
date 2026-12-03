import { z } from "zod";

export const shipmentRegistrationSchema = z.object({
  carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"]),
  trackingNumber: z.string().trim().min(4).max(120),
  courierName: z.string().trim().max(120).optional(),
  shippingNotes: z.string().trim().max(1000).optional()
}).refine((value) => value.carrier !== "OTHER" || Boolean(value.courierName), {
  message: "Enter the courier name for other carriers."
});
