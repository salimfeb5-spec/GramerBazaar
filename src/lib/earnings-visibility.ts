/**
 * Admin-controlled Earnings visibility (Vendor.hideEarningsTab).
 *
 * When an admin hides Earnings for a vendor, that vendor cannot see the Earnings tab, payouts,
 * Stripe settings or PayPal/Venmo payout settings — in navigation, on pages, through direct URLs
 * (/vendor/earnings, /vendor/payouts) or through the APIs behind them. Payouts keep running; only
 * visibility changes. Admins are never affected (admin payout pages do not use these checks).
 */
import { cache } from "react";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logSecurityEvent } from "@/lib/security-audit";

export const EARNINGS_HIDDEN_MESSAGE = "Access denied. Earnings and payout information is not available for this account. Contact GramerBazaar support if you need payout details.";

/** True when the signed-in user is a vendor whose Earnings area is hidden by an admin. Admins: always false. */
export const earningsHiddenForUser = cache(async (userId: string): Promise<boolean> => {
  const vendor = await prisma.vendor.findUnique({ where: { userId }, select: { hideEarningsTab: true } });
  return vendor?.hideEarningsTab === true;
});

/** Same check for the current session (navigation, dashboards). */
export const earningsHiddenForCurrentUser = cache(async (): Promise<boolean> => {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") return false;
  return earningsHiddenForUser(session.user.id);
});

/** Pages: send a vendor whose Earnings area is hidden back to the vendor dashboard (and log the attempt). */
export async function redirectIfEarningsHidden(userId: string, path: string) {
  if (!await earningsHiddenForUser(userId)) return;
  await logSecurityEvent("EARNINGS_ACCESS_BLOCKED", { userId, detail: `Blocked direct visit to ${path}` });
  redirect("/vendor?earnings=hidden");
}

/** APIs: a 403 response when the vendor's Earnings area is hidden, otherwise null. */
export async function earningsHiddenResponse(userId: string, endpoint: string) {
  if (!await earningsHiddenForUser(userId)) return null;
  await logSecurityEvent("EARNINGS_ACCESS_BLOCKED", { userId, detail: `Blocked API request to ${endpoint}` });
  return NextResponse.json({ error: EARNINGS_HIDDEN_MESSAGE, code: "EARNINGS_HIDDEN" }, { status: 403 });
}
