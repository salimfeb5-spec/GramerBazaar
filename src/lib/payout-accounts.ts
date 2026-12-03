import { z } from "zod";
import { VENDOR_PAYOUT_METHODS } from "@/lib/payout-routing";

/**
 * Vendor payout accounts (stored on Vendor.paypalEmail / Vendor.venmoUsername).
 * PayPal and Venmo are where a SELLER is paid, so they belong to the Vendor model only.
 * Customers pay with Stripe, PayPal or Venmo to GramerBazaar; this is only where the vendor is paid out.
 */
export const VENMO_USERNAME_PATTERN = /^[a-zA-Z0-9_-]{5,30}$/;

export const vendorPayoutAccountsSchema = z.object({
  paypalEmail: z.string().trim().toLowerCase().max(254)
    .refine((value) => value === "" || z.email().safeParse(value).success, "Enter a valid PayPal email address.")
    .optional(),
  venmoUsername: z.string().trim().max(31)
    .transform((value) => value.replace(/^@/, ""))
    .refine((value) => value === "" || VENMO_USERNAME_PATTERN.test(value), "Venmo usernames are 5-30 letters, numbers, dashes or underscores.")
    .optional(),
  payoutMethod: z.enum(VENDOR_PAYOUT_METHODS).optional()
}).strict();

export type VendorPayoutAccountsInput = z.infer<typeof vendorPayoutAccountsSchema>;

/** Empty strings clear a field; omitted fields are left unchanged. */
export function payoutAccountsUpdateData(input: VendorPayoutAccountsInput) {
  return {
    ...(input.paypalEmail !== undefined ? { paypalEmail: input.paypalEmail || null } : {}),
    ...(input.venmoUsername !== undefined ? { venmoUsername: input.venmoUsername || null } : {}),
    ...(input.payoutMethod !== undefined ? { payoutMethod: input.payoutMethod } : {})
  };
}
