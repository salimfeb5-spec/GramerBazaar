import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { approveVendorPayout, PayoutBelowMinimumError } from "@/lib/order-payout-workflow";
import { getStripe } from "@/lib/stripe";
import { isOwnerRole } from "@/lib/admin-roles";

const bodySchema = z.object({ overrideMinimum: z.boolean().optional() }).strict();

/** "Release Payment": card orders → Stripe Connect transfer; PayPal/Venmo orders → PayPal Payouts. */
export async function POST(request: Request, { params }: { params: Promise<{ payoutId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-payout-approval", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isOwnerRole(session.user.role)) {
    return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  }
  const raw: unknown = await request.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(raw ?? {});
  const options = parsed.success ? parsed.data : {};
  const { payoutId } = await params;
  try {
    const payout = await approveVendorPayout(payoutId, session.user.id, getStripe(), options);
    const pending = payout.transferStatus === "PROCESSING" && payout.payoutProvider === "PAYPAL_PAYOUTS";
    return NextResponse.json({ status: pending ? "PROCESSING" : payout.status, pending, payoutProvider: payout.payoutProvider, payoutTransactionId: payout.payoutTransactionId, releasedAt: payout.releasedAt });
  } catch (error) {
    if (error instanceof PayoutBelowMinimumError) {
      return NextResponse.json({ error: error.message, code: "BELOW_MINIMUM", total: error.total, minimum: error.minimum }, { status: 409 });
    }
    console.error("Payout release failed.", { payoutId, error });
    const detail = error instanceof Error ? error.message : "";
    const safe = detail.includes("PayPal") || detail.includes("Venmo") || detail.includes("not eligible") || detail.includes("Stripe Connect account") || detail.includes("insufficient") || detail.includes("balance");
    return NextResponse.json({ error: safe ? detail : "Payout could not be released. Check eligibility and the payout status before retrying." }, { status: 409 });
  }
}
