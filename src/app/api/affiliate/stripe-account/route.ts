import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { syncAffiliateStripeAccount } from "@/lib/affiliate-stripe-connect";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { getSiteUrl } from "@/lib/site-url";

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "affiliate-stripe-onboarding", limit: 10, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "AFFILIATE") {
    return NextResponse.json({ error: "Affiliate sign-in is required." }, { status: 403 });
  }
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null || !("action" in body) ||
      (body.action !== "connect" && body.action !== "sync" && body.action !== "manage")) {
    return NextResponse.json({ error: "Choose a valid Stripe payment action." }, { status: 400 });
  }
  try {
    const affiliate = await prisma.user.findFirst({
      where: { id: session.user.id, role: "AFFILIATE", isActive: true, emailVerified: { not: null } },
      select: { id: true, email: true, registrationCountry: true, affiliatePayoutAccount: { select: { stripeAccountId: true } } }
    });
    if (!affiliate) return NextResponse.json({ error: "An active, verified affiliate account is required." }, { status: 403 });
    if (!affiliate.email) return NextResponse.json({ error: "Add an email address before connecting payouts." }, { status: 400 });
    const stripe = getStripe();
    if (body.action !== "connect") {
      if (!affiliate.affiliatePayoutAccount) return NextResponse.json({ error: "Connect a Stripe account first." }, { status: 400 });
      const account = await stripe.accounts.retrieve(affiliate.affiliatePayoutAccount.stripeAccountId);
      await syncAffiliateStripeAccount(prisma, account, affiliate.id);
      if (body.action === "sync") return NextResponse.json({ synced: true });
      const link = await stripe.accounts.createLoginLink(account.id);
      return NextResponse.json({ url: link.url });
    }
    const baseUrl = getSiteUrl();
    if (!baseUrl) return NextResponse.json({ error: "Set NEXTAUTH_URL (the site URL) before connecting Stripe." }, { status: 503 });
    const account = affiliate.affiliatePayoutAccount
      ? await stripe.accounts.retrieve(affiliate.affiliatePayoutAccount.stripeAccountId)
      : await stripe.accounts.create({
        type: "express",
        ...(affiliate.registrationCountry ? { country: affiliate.registrationCountry.toUpperCase() } : {}),
        email: affiliate.email,
        capabilities: { transfers: { requested: true } },
        metadata: { affiliateUserId: affiliate.id }
      }, { idempotencyKey: `affiliate-connect-${affiliate.id}` });
    await syncAffiliateStripeAccount(prisma, account, affiliate.id);
    const link = await stripe.accountLinks.create({
      account: account.id,
      refresh_url: new URL("/affiliate?connect=refresh", baseUrl).toString(),
      return_url: new URL("/affiliate?connect=complete", baseUrl).toString(),
      type: "account_onboarding",
      collection_options: { fields: "eventually_due" }
    });
    return NextResponse.json({ url: link.url });
  } catch (error) {
    console.error("Could not manage affiliate Stripe account.", error);
    return NextResponse.json({ error: "Could not manage the Stripe account. Please try again or contact support." }, { status: 503 });
  }
}
