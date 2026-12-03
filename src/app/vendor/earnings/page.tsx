import { PortalNavigation } from "@/components/PortalNavigation";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { VendorPaymentInformation } from "@/components/VendorPaymentInformation";
import { resolveVendorPayoutMethod } from "@/lib/payout-routing";
import { checkPayoutAccess, payoutAccessReasonText } from "@/lib/payout-access";
import { SecurityCodeGate } from "@/components/SecurityCodeGate";
import { maskEmail } from "@/lib/security-otp";
import { logSecurityEvent } from "@/lib/security-audit";
import { redirectIfEarningsHidden } from "@/lib/earnings-visibility";

export const dynamic = "force-dynamic";

export default async function VendorEarningsPage() {
  const { session, vendor } = await requireVendor();
  // Admin can hide this whole area per vendor (Vendor.hideEarningsTab): direct URL → vendor dashboard.
  await redirectIfEarningsHidden(session.user.id, "/vendor/earnings");
  // Earnings / payout settings require an email OTP on each new device (remembered 30 days).
  const access = await checkPayoutAccess(session.user.id);
  if (!access.granted) {
    await logSecurityEvent("PAYOUT_ACCESS_REQUIRED", { userId: session.user.id, detail: `Earnings page: ${access.reason}` });
    return <main className="subpage">
      <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Seller payments</span>
      <h1>Earnings &amp; payouts</h1>
      <PortalNavigation type="vendor" />
      <SecurityCodeGate reason={payoutAccessReasonText[access.reason]} maskedEmail={maskEmail(session.user.email ?? "")} />
    </main>;
  }
  const [paidItems, totals, payouts, payoutLedger, replacementLedger, refundLedger, commissionReversalLedger, wallet, nextPayoutOrder, caseHistory, disputes, bankPayouts] = await Promise.all([
    prisma.orderItem.findMany({
      where: { vendorId: vendor.id, order: { paymentStatus: { in: ["PAID", "REFUNDED"] } } },
      include: { order: { select: { orderNumber: true, createdAt: true, status: true, returnWindowEndsAt: true, deliveryAcceptedAt: true, payoutReadyAt: true } } },
      orderBy: { order: { createdAt: "desc" } },
      take: 100
    }),
    prisma.orderItem.aggregate({
      where: { vendorId: vendor.id, order: { paymentStatus: { in: ["PAID", "REFUNDED"] } } },
      _sum: { vendorEarnings: true, marketplaceFee: true }
    }),
    prisma.vendorPayout.findMany({
      where: { vendorId: vendor.id },
      include: { attempts: { orderBy: { attemptNumber: "desc" } } },
      orderBy: { createdAt: "desc" },
      take: 100
    }),
    prisma.financialLedgerEntry.aggregate({ where: { vendorId: vendor.id, accountType: "VENDOR", type: "PAYOUT" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { vendorId: vendor.id, accountType: "VENDOR", type: "REPLACEMENT" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { vendorId: vendor.id, accountType: "VENDOR", type: "REFUND" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { vendorId: vendor.id, accountType: "MARKETPLACE", type: "COMMISSION_REVERSAL" }, _sum: { amount: true } }),
    prisma.vendorWallet.findUnique({ where: { vendorId: vendor.id } }),
    prisma.order.findFirst({
      where: {
        status: "RETURN_WINDOW_ACTIVE",
        paymentStatus: "PAID",
        returnWindowEndsAt: { not: null },
        items: { some: { vendorId: vendor.id } },
        deliveryDisputes: { none: { status: { in: ["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW", "REFUND_APPROVED", "CARRIER_LOSS"] } } },
        returnCases: { none: { status: { notIn: ["RETURN_REJECTED", "REPLACEMENT_REJECTED", "RETURN_CLOSED", "REPLACEMENT_CLOSED", "REFUNDED"] } } }
      },
      select: { returnWindowEndsAt: true },
      orderBy: { returnWindowEndsAt: "asc" }
    }),
    prisma.returnCase.findMany({
      where: { vendorId: vendor.id },
      include: { order: { select: { orderNumber: true } }, refunds: { select: { amount: true, status: true } } },
      orderBy: { createdAt: "desc" },
      take: 100
    }),
    prisma.deliveryDispute.findMany({
      where: { order: { items: { some: { vendorId: vendor.id } } } },
      include: { order: { select: { orderNumber: true } }, refundRecord: { select: { amount: true, status: true } } },
      orderBy: { createdAt: "desc" },
      take: 100
    }),
    prisma.stripeBankPayout.findMany({ where: { vendorId: vendor.id }, orderBy: { createdAt: "desc" }, take: 100 })
  ]);
  const gross = paidItems.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0);
  const commission = Number(totals._sum.marketplaceFee ?? 0) + Number(commissionReversalLedger._sum.amount ?? 0);
  const refundAmount = Math.abs(Number(refundLedger._sum.amount ?? 0));
  const replacementCost = Math.abs(Number(replacementLedger._sum.amount ?? 0));
  const earnings = Number(totals._sum.vendorEarnings ?? 0) - refundAmount - replacementCost;
  const paidOut = Math.max(0, -Number(payoutLedger._sum.amount ?? 0));
  const [reversalLines, openPaymentDisputes] = await Promise.all([
    prisma.paymentReversalAllocation.findMany({
      where: { vendorId: vendor.id, reversal: { status: "SETTLED" } },
      include: { reversal: { select: { source: true, provider: true, settledAt: true, order: { select: { orderNumber: true } } } }, orderItem: { select: { productName: true } } },
      orderBy: { reversal: { settledAt: "desc" } },
      take: 50
    }),
    prisma.payPalDispute.findMany({
      where: { status: { not: "RESOLVED" }, order: { items: { some: { vendorId: vendor.id } } } },
      select: { id: true, provider: true, status: true, createdAt: true, order: { select: { orderNumber: true } } },
      orderBy: { createdAt: "desc" }
    })
  ]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Seller studio</span>
    <h1>Earnings</h1>
    <PortalNavigation type="vendor" />
    <h2>Earnings summary</h2>
    <div className="portal-grid">
      {[["Available balance", wallet?.availableBalance ?? 0], ["Pending balance", wallet?.pendingBalance ?? 0], ["Lifetime earnings after adjustments", earnings]].map(([label, amount]) =>
        <article className="portal-card" key={String(label)}><p>{String(label)}</p><strong>{formatCurrency(Number(amount))}</strong></article>)}
    </div>
    <VendorPaymentInformation
      maskedAccountId={vendor.stripeAccountId ? `acct_****${vendor.stripeAccountId.slice(-4)}` : null}
      payoutsEnabled={vendor.stripePayoutsEnabled}
      detailsSubmitted={vendor.stripeDetailsSubmitted}
      paypalEmail={vendor.paypalEmail ?? null}
      venmoUsername={vendor.venmoUsername ?? null}
      payoutMethod={resolveVendorPayoutMethod(vendor)}
      payoutMethodChosen={vendor.payoutMethod !== null}
      paypalVerified={Boolean(vendor.paypalVerifiedAt)}
    />
    <h2>Earnings details</h2>
    <div className="portal-grid">
      {[["Recent paid sales (up to 100 items)", gross], ["Marketplace commission after reversals", commission], ["Refunds", refundAmount], ["Replacement costs", replacementCost], ["Vendor earnings after adjustments", earnings], ["Net transferred", paidOut]].map(([label, amount]) =>
        <article className="portal-card" key={label}><p>{label}</p><strong>{formatCurrency(Number(amount))}</strong></article>)}
    </div>
    <h2>Vendor wallet</h2>
    <div className="portal-grid">
      {[["Held balance / pending earnings", wallet?.pendingBalance ?? 0], ["Available earnings", wallet?.availableBalance ?? 0], ["Paid balance", wallet?.paidBalance ?? 0], ["Recovery balance", wallet?.recoveryBalance ?? 0], ["Refund deductions", wallet?.refundDeductions ?? 0], ["Commission deductions", wallet?.commissionDeductions ?? 0], ["Recovered amount to date", wallet?.recoveredAmount ?? 0]].map(([label, amount]) =>
        <article className="portal-card" key={String(label)}><p>{String(label)}</p><strong>{formatCurrency(Number(amount))}</strong></article>)}
      <article className="portal-card"><p>Next scheduled release</p><strong>{nextPayoutOrder?.returnWindowEndsAt?.toLocaleDateString() ?? "No payout currently scheduled"}</strong></article>
    </div>
    {Number(wallet?.recoveryBalance ?? 0) > 0 && <div className="notice">Your recovery balance is being collected from future earnings before they become available for payout.</div>}
    <h2>Payment disputes &amp; reversals</h2>
    <div className="portal-grid">
      <article className="portal-card"><p>Open payment disputes (payout on hold)</p><strong>{openPaymentDisputes.length}</strong></article>
      <article className="portal-card"><p>Recovery balance (deducted from future payouts)</p><strong>{formatCurrency(Number(wallet?.recoveryBalance ?? 0))}</strong></article>
    </div>
    {openPaymentDisputes.map((dispute) => <p key={dispute.id} className="notice">
      {dispute.provider === "VENMO" ? "Venmo" : "PayPal"} dispute on order {dispute.order?.orderNumber ?? "—"} · {dispute.status.replaceAll("_", " ").toLowerCase()} · opened {dispute.createdAt.toLocaleDateString()}. Your payout for this order is on hold until it is resolved.
    </p>)}
    {!reversalLines.length ? <p>No payment reversals.</p> : <div style={{ display: "grid", gap: 8 }}>
      {reversalLines.map((line) => <article className="portal-card" key={line.id}>
        <p><strong>{line.reversal.order.orderNumber}</strong> · {line.orderItem.productName} · {line.reversal.source === "DISPUTE_LOST" ? "Dispute lost" : line.reversal.source === "CAPTURE_REVERSED" ? "Chargeback" : "Refund in PayPal"} ({line.reversal.provider === "VENMO" ? "Venmo" : "PayPal"}) · {line.reversal.settledAt?.toLocaleDateString() ?? ""}</p>
        <p>Earnings reversed {formatCurrency(Number(line.vendorAmount))}{Number(line.recoveryAmount) > 0 ? ` · ${formatCurrency(Number(line.recoveryAmount))} already paid out, added to recovery balance` : " · deducted before payout"}</p>
      </article>)}
    </div>}
    <div className="notice">Transfers are held until delivery is accepted, the dispute period and return window pass, and no open case blocks release.</div>
    <h2>Paid order items</h2>
    {!paidItems.length ? <div className="empty-state">Paid sales will appear here.</div> : <div style={{ display: "grid", gap: 10 }}>{paidItems.map((item) => <article className="portal-card" key={item.id}>
      <strong>{item.productName} × {item.quantity}</strong>
      <p>{item.order.orderNumber} · {item.order.createdAt.toLocaleDateString()} · {item.order.status.replaceAll("_", " ")}{item.order.deliveryAcceptedAt ? ` · delivery accepted ${item.order.deliveryAcceptedAt.toLocaleDateString()}` : ""}{item.order.returnWindowEndsAt ? ` · return window ends ${item.order.returnWindowEndsAt.toLocaleDateString()}` : ""}{item.order.payoutReadyAt ? ` · payout ready ${item.order.payoutReadyAt.toLocaleDateString()}` : ""}</p>
      <p>Commission {formatCurrency(Number(item.marketplaceFee))} · Earnings {formatCurrency(Number(item.vendorEarnings))}</p>
    </article>)}</div>}
    <h2 id="payouts" style={{ marginTop: 28 }}>Transfers</h2>
    {!payouts.length ? <div className="empty-state">No vendor transfers yet.</div> : <div style={{ display: "grid", gap: 10 }}>{payouts.map((payout) => <article className="portal-card" key={payout.id}>
      <strong>{formatCurrency(Number(payout.amount))}</strong><p>Order {payout.orderId} · {payout.status.toLowerCase()} · Transfer {payout.transferStatus.toLowerCase()} · {payout.createdAt.toLocaleDateString()}</p>
      <p>Attempt count {payout.attemptCount}{payout.lastAttemptAt ? ` · Last attempt ${payout.lastAttemptAt.toLocaleString()}` : ""}{payout.failureReason ? ` · ${payout.failureReason}` : ""}</p>
      {payout.attempts.map((attempt) => <p key={attempt.id}>Attempt {attempt.attemptNumber} · {attempt.status}{attempt.stripeTransferId ? ` · ${attempt.stripeTransferId}` : ""}{attempt.failureReason ? ` · ${attempt.failureReason}` : ""}</p>)}
    </article>)}</div>}
    <h2>Refund history</h2>
    {!caseHistory.length ? <div className="empty-state">No vendor return or refund history.</div> : caseHistory.map((item) => <article className="portal-card" key={item.id}>
      <p>{item.order.orderNumber} · {item.requestType.toLowerCase()} · {item.status.replaceAll("_", " ")}</p>
      {item.refunds.map((refund, index) => <p key={`${item.id}-refund-${index}`}>{formatCurrency(Number(refund.amount))} · {refund.status}</p>)}
    </article>)}
    <h2>Delivery dispute history</h2>
    {!disputes.length ? <div className="empty-state">No delivery disputes involving your orders.</div> : disputes.map((item) => <article className="portal-card" key={item.id}>
      <p>{item.order.orderNumber} · {item.reason.replaceAll("_", " ")} · {item.status.replaceAll("_", " ")}</p>
      {item.refundRecord && <p>Refund {formatCurrency(Number(item.refundRecord.amount))} · {item.refundRecord.status}</p>}
      {item.resolution && <p>{item.resolution}</p>}
    </article>)}
    <h2>Stripe bank payout history</h2>
    {!bankPayouts.length ? <div className="empty-state">Stripe bank payouts will appear here after Connect activity.</div> : bankPayouts.map((payout) => <article className="portal-card" key={payout.id}>
      <p>{formatCurrency(Number(payout.amount))} · {payout.status} · {payout.arrivalDate?.toLocaleDateString() ?? "Arrival date pending"}</p>
      {payout.failureMessage && <p className="form-error">{payout.failureMessage}</p>}
    </article>)}
  </main>;
}
