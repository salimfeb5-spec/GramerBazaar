import type { Prisma } from "@prisma/client";

/**
 * Order filter: no PayPal/Venmo dispute is open. Used next to the existing Stripe
 * `stripeDisputes` filters wherever payouts and delivery acceptance are gated.
 */
export const noActivePayPalDispute = { none: { status: { not: "RESOLVED" } } } satisfies Prisma.PayPalDisputeListRelationFilter;

/** PayPal outcomes where the buyer got the money back (dispute lost). */
export const LOST_PAYPAL_DISPUTE_OUTCOMES = ["RESOLVED_BUYER_FAVOUR", "ACCEPTED"] as const;

/** Order filter: no open and no lost PayPal/Venmo dispute (affiliate approval, like Stripe's "lost"). */
export const noOpenOrLostPayPalDispute = {
  none: { OR: [{ status: { not: "RESOLVED" } }, { outcome: { in: [...LOST_PAYPAL_DISPUTE_OUTCOMES] } }] }
} satisfies Prisma.PayPalDisputeListRelationFilter;
