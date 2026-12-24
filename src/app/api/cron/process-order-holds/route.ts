import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { autoReleasePayouts, processDeliveryAndPayouts, syncPendingPayPalPayouts } from "@/lib/order-payout-workflow";
import { processCustomerOrderEmailDeliveries } from "@/lib/customer-order-emails";
import { processVendorOrderEmailDeliveries } from "@/lib/vendor-order-emails";
import { processStaffOrderNotifications } from "@/lib/staff-order-notifications";
import { syncStaleEasyPostTrackers } from "@/lib/easypost-workflow";
import { grantEligibleVipCustomers } from "@/lib/vip-customers";
import { processAffiliateApprovals } from "@/lib/affiliate-eligibility";
import { processAffiliatePayouts, type AffiliateStripeClient } from "@/lib/affiliate-payout";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { reconcileAbandonedPayPalOrders } from "@/lib/paypal-checkout";
import { reconcilePendingPayPalRefunds } from "@/lib/paypal-refund-sync";
import { reconcilePayPalDisputes } from "@/lib/paypal-disputes";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization") ?? "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!secret || !supplied) return false;
  const expectedBuffer = Buffer.from(secret);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length && timingSafeEqual(expectedBuffer, suppliedBuffer);
}

async function run(request: Request) {
  if (!isAuthorized(request)) {
    await recordCronRejected("process-order-holds");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  try {
    const [result, vendorEmails, customerEmails, easypost, vipGranted, staffEmails] = await Promise.all([
      processDeliveryAndPayouts(),
      processVendorOrderEmailDeliveries(),
      processCustomerOrderEmailDeliveries(),
      syncStaleEasyPostTrackers(),
      grantEligibleVipCustomers(),
      processStaffOrderNotifications().catch((error: unknown) => ({ sent: 0, failed: 0, error: error instanceof Error ? error.message : "Staff order emails failed." }))
    ]);
    // Auto release (admin setting, OFF by default) runs after payouts were promoted to READY above.
    let autoRelease: Awaited<ReturnType<typeof autoReleasePayouts>> | { error: string };
    try {
      autoRelease = await autoReleasePayouts(getStripe());
    } catch (error) {
      console.error("Auto release failed.", error);
      autoRelease = { error: "Auto release failed." };
    }
    let paypalReconciliation: {
      orders: Awaited<ReturnType<typeof reconcileAbandonedPayPalOrders>>;
      refunds: Awaited<ReturnType<typeof reconcilePendingPayPalRefunds>> | { skipped: true };
      disputes: Awaited<ReturnType<typeof reconcilePayPalDisputes>> | { skipped: true };
      vendorPayouts: Awaited<ReturnType<typeof syncPendingPayPalPayouts>> | { skipped: true };
    } | { error: string };
    try {
      const orders = await reconcileAbandonedPayPalOrders();
      const configured = !("skipped" in orders);
      paypalReconciliation = {
        orders,
        refunds: configured ? await reconcilePendingPayPalRefunds() : { skipped: true },
        disputes: configured ? await reconcilePayPalDisputes() : { skipped: true },
        vendorPayouts: configured ? await syncPendingPayPalPayouts() : { skipped: true }
      };
    } catch (error) {
      console.error("PayPal reconciliation failed.", error);
      paypalReconciliation = { error: "PayPal reconciliation failed." };
    }
    const affiliateApprovals = await processAffiliateApprovals(prisma);
    let affiliatePayouts: Awaited<ReturnType<typeof processAffiliatePayouts>> | { skipped: true } | { error: string } = { skipped: true };
    if (process.env.AFFILIATE_AUTO_PAYOUTS === "true") {
      try {
        affiliatePayouts = await processAffiliatePayouts(prisma, getStripe() as unknown as AffiliateStripeClient);
      } catch (error) {
        console.error("Affiliate payout processing failed.", error);
        affiliatePayouts = { error: "Affiliate payout processing failed." };
      }
    }
    await recordCronRun("process-order-holds", startedAt);
    return NextResponse.json({ processed: true, ...result, vendorEmails, staffEmails, customerEmails, easypost, vipGranted, autoRelease, paypalReconciliation, affiliateApprovals, affiliatePayouts });
  } catch (error) {
    console.error("Order-hold and payout job failed.", error);
    await recordCronRun("process-order-holds", startedAt, error);
    return NextResponse.json({ error: "Order-hold and payout processing failed." }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return run(request);
}

export async function POST(request: Request) {
  return run(request);
}
