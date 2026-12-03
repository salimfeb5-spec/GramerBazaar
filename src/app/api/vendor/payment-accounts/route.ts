import { NextResponse } from "next/server";
import { requirePayoutAccess } from "@/lib/payout-access";
import { earningsHiddenResponse } from "@/lib/earnings-visibility";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { payoutAccountsUpdateData, vendorPayoutAccountsSchema } from "@/lib/payout-accounts";
import { payoutDestinationFor, payoutMethodLabels, resolveVendorPayoutMethod } from "@/lib/payout-routing";

/** Save the signed-in seller's payout accounts (PayPal email, Venmo username) and preferred payout method. */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "vendor-payment-accounts", limit: 15, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") {
    return NextResponse.json({ error: "Only signed-in sellers can update payout accounts." }, { status: 403 });
  }
  // Earnings area hidden by an admin → no payout settings either.
  const hidden = await earningsHiddenResponse(session.user.id, "/api/vendor/payment-accounts");
  if (hidden) return hidden;
  // PayPal / Venmo payout settings: email OTP on this device first.
  const gate = await requirePayoutAccess(session.user.id);
  if (gate) return NextResponse.json(gate.body, { status: gate.status });

  const parsed = vendorPayoutAccountsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check your payout account details and try again." }, { status: 400 });
  }

  try {
    const current = await prisma.vendor.findUnique({
      where: { userId: session.user.id },
      select: { id: true, stripeAccountId: true, paypalEmail: true, venmoUsername: true, payoutMethod: true }
    });
    if (!current) return NextResponse.json({ error: "Your seller profile was not found." }, { status: 404 });
    const data = payoutAccountsUpdateData(parsed.data);
    const next = { ...current, ...data };
    // A PayPal / Venmo preference must point at an account that exists after this update.
    // ("STRIPE" = Stripe Connect, the default; Stripe Connect is required for every vendor.)
    if (next.payoutMethod && next.payoutMethod !== "STRIPE" && !payoutDestinationFor(next.payoutMethod, next)) {
      const missing = next.payoutMethod === "PAYPAL" ? "Add your PayPal email" : "Add your Venmo username";
      return NextResponse.json({ error: `${missing} before choosing ${payoutMethodLabels[next.payoutMethod]} as your payout method.` }, { status: 400 });
    }
    // A new (or removed) PayPal email must be verified again before PayPal checkout is offered.
    const paypalChanged = data.paypalEmail !== undefined && data.paypalEmail !== current.paypalEmail;
    const vendor = await prisma.vendor.update({
      where: { id: current.id },
      data: { ...data, ...(paypalChanged ? { paypalVerifiedAt: null } : {}) },
      select: { paypalEmail: true, venmoUsername: true, payoutMethod: true, stripeAccountId: true, paypalVerifiedAt: true }
    });
    return NextResponse.json({ updated: true, paypalEmail: vendor.paypalEmail, venmoUsername: vendor.venmoUsername, payoutMethod: resolveVendorPayoutMethod(vendor), paypalVerified: Boolean(vendor.paypalEmail && vendor.paypalVerifiedAt) });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "Your seller profile was not found." }, { status: 404 });
    }
    console.error("Vendor payout account update failed.", error);
    return NextResponse.json({ error: "We could not save your payout accounts." }, { status: 500 });
  }
}
