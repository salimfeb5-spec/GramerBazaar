import { z } from "zod";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import {
  claimAffiliatePayout,
  executeAffiliatePayout,
  releaseAffiliatePayoutHold,
  resolveAffiliatePayout,
  retryAffiliatePayout,
  type AffiliateStripeClient
} from "@/lib/affiliate-payout";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { isOwnerRole } from "@/lib/admin-roles";

const id = z.string().min(1).max(100);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("retry"), payoutId: id }),
  z.object({ action: z.literal("resolve"), payoutId: id }),
  z.object({ action: z.literal("pay"), affiliateId: id }),
  z.object({ action: z.literal("release-hold"), affiliateId: id })
]);

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-affiliate-payouts", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  // Payout Management: Master Admin only.
  if (!session?.user?.id || !isOwnerRole(session.user.role)) {
    return NextResponse.json({ error: "Only the Master Admin can manage payouts." }, { status: 403 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid affiliate payout action." }, { status: 400 });
  const input = parsed.data;
  try {
    const stripe = getStripe() as unknown as AffiliateStripeClient;
    if (input.action === "retry") return NextResponse.json(await retryAffiliatePayout(prisma, stripe, input.payoutId));
    if (input.action === "resolve") return NextResponse.json(await resolveAffiliatePayout(prisma, stripe, input.payoutId));
    if (input.action === "release-hold") {
      await releaseAffiliatePayoutHold(prisma, input.affiliateId);
      return NextResponse.json({ status: "released" });
    }
    const payoutId = await claimAffiliatePayout(prisma, input.affiliateId);
    if (!payoutId) {
      return NextResponse.json({ error: "No payable approved earnings (check the $1.00 minimum, payout hold, Stripe account and open cases)." }, { status: 409 });
    }
    return NextResponse.json(await executeAffiliatePayout(prisma, stripe, payoutId));
  } catch (error) {
    console.error("Affiliate payout admin action failed.", { action: input.action, error });
    const detail = error instanceof Error && ["release-hold", "resolve"].includes(input.action) ? error.message : "Affiliate payout action failed. Review the payout history before retrying.";
    return NextResponse.json({ error: detail }, { status: 409 });
  }
}
