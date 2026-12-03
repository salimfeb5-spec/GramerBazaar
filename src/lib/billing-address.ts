import { z } from "zod";

export const billingAddressSchema = z.object({
  name: z.string().trim().min(2).max(100),
  addressLine: z.string().trim().min(5).max(250),
  addressLine2: z.string().trim().max(250).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
  postalCode: z.string().trim().max(20).optional(),
  country: z.string().trim().length(2).transform((value) => value.toUpperCase())
});
