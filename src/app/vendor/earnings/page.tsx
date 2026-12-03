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
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function VendorEarningsPage() {
  const t = await getT();
  const { session, vendor } = await requireVendor();
  // Admin can hide this whole area per vendor (Vendor.hideEarningsTab): direct URL → vendor dashboard.
  await redirectIfEarningsHidden(session.user.id, "/vendor/earnings");
  // Earnings / payout settings require an email OTP on each new device (remembered 30 days).
  const access = await checkPayoutAccess(session.user.id);
  if (!access.granted) {
    await logSecurityEvent("PAYOUT_ACCESS_REQUIRED", { userId: session.user.id, detail: `Earnings page: ${access.reason}` });
    return <main className="subpage">
      <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller payments")}</span>
      <h1>{t("Earnings & payouts")}</h1>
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio")}</span>
    <h1>{t("Earnings")}</h1>
    <PortalNavigation type="vendor" />
    <h2>{t("Earnings summary")}</h2>
    <div className="portal-grid">
      {[["Available balance", wallet?.availableBalance ?? 0], ["Pending balance", wallet?.pendingBalance ?? 0], ["Lifetime earnings after adjustments", earnings]].map(([label, amount]) =>
        <article className="portal-card" key={String(label)}><p>{String(label)}</p><strong>{t.money(Number(amount))}</strong></article>)}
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
    <h2>{t("Earnings details")}</h2>
    <div className="portal-grid">
      {[["Recent paid sales (up to 100 items)", gross], ["Marketplace commission after reversals", commission], ["Refunds", refundAmount], ["Replacement costs", replacementCost], ["Vendor earnings after adjustments", earnings], ["Net transferred", paidOut]].map(([label, amount]) =>
        <article className="portal-card" key={label}><p>{label}</p><strong>{t.money(Number(amount))}</strong></article>)}
    </div>
    <h2>{t("Vendor wallet")}</h2>
    <div className="portal-grid">
      {[["Held balance / pending earnings", wallet?.pendingBalance ?? 0], ["Available earnings", wallet?.availableBalance ?? 0], ["Paid balance", wallet?.paidBalance ?? 0], ["Recovery balance", wallet?.recoveryBalance ?? 0], ["Refund deductions", wallet?.refundDeductions ?? 0], ["Commission deductions", wallet?.commissionDeductions ?? 0], ["Recovered amount to date", wallet?.recoveredAmount ?? 0]].map(([label, amount]) =>
        <article className="portal-card" key={String(label)}><p>{String(label)}</p><strong>{t.money(Number(amount))}</strong></article>)}
      <article className="portal-card"><p>{t("Next scheduled release")}</p><strong>{(nextPayoutOrder?.returnWindowEndsAt ? t.date(nextPayoutOrder.returnWindowEndsAt) : null) ?? t("No payout currently scheduled")}</strong></article>
    </div>
    {Number(wallet?.recoveryBalance ?? 0) > 0 && <div className="notice">{t("Your recovery balance is being collected from future earnings before they become available for payout.")}</div>}
    <h2>{t("Payment disputes & reversals")}</h2>
    <div className="portal-grid">
      <article className="portal-card"><p>{t("Open payment disputes (payout on hold)")}</p><strong>{t.num(openPaymentDisputes.length)}</strong></article>
      <article className="portal-card"><p>{t("Recovery balance (deducted from future payouts)")}</p><strong>{t.money(Number(wallet?.recoveryBalance ?? 0))}</strong></article>
    </div>
    {openPaymentDisputes.map((dispute) => <p key={dispute.id} className="notice">
      {dispute.provider === "VENMO" ? t("Venmo") : t("PayPal")}{" "}{t("dispute on order")}{" "}{dispute.order?.orderNumber ?? "—"} · {t.status(dispute.status, dispute.status.replaceAll("_", " ").toLowerCase())}{" "}{t("· opened")}{" "}{t.date(dispute.createdAt, { year: "numeric", month: "numeric", day: "numeric" })}{t(". Your payout for this order is on hold until it is resolved.")}</p>)}
    {!reversalLines.length ? <p>{t("No payment reversals.")}</p> : <div style={{ display: "grid", gap: 8 }}>
      {reversalLines.map((line) => <article className="portal-card" key={line.id}>
        <p><strong>{line.reversal.order.orderNumber}</strong> · {line.orderItem.productName} · {line.reversal.source === "DISPUTE_LOST" ? t("Dispute lost") : line.reversal.source === "CAPTURE_REVERSED" ? t("Chargeback") : t("Refund in PayPal")} ({line.reversal.provider === "VENMO" ? t("Venmo") : t("PayPal")}) · {line.reversal.settledAt ? t.date(line.reversal.settledAt) : ""}</p>
        <p>{t("Earnings reversed")}{" "}{t.money(Number(line.vendorAmount))}{Number(line.recoveryAmount) > 0 ? ` · ${t.money(Number(line.recoveryAmount))} already paid out, added to recovery balance` : t(" · deducted before payout")}</p>
      </article>)}
    </div>}
    <div className="notice">{t("Transfers are held until delivery is accepted, the dispute period and return window pass, and no open case blocks release.")}</div>
    <h2>{t("Paid order items")}</h2>
    {!paidItems.length ? <div className="empty-state">{t("Paid sales will appear here.")}</div> : <div style={{ display: "grid", gap: 10 }}>{paidItems.map((item) => <article className="portal-card" key={item.id}>
      <strong>{item.productName} × {t.num(item.quantity)}</strong>
      <p>{item.order.orderNumber} · {t.date(item.order.createdAt, { year: "numeric", month: "numeric", day: "numeric" })} · {t.status(item.order.status, item.order.status.replaceAll("_", " "))}{item.order.deliveryAcceptedAt ? ` · delivery accepted ${t.date(item.order.deliveryAcceptedAt, { year: "numeric", month: "numeric", day: "numeric" })}` : ""}{item.order.returnWindowEndsAt ? ` · return window ends ${t.date(item.order.returnWindowEndsAt, { year: "numeric", month: "numeric", day: "numeric" })}` : ""}{item.order.payoutReadyAt ? ` · payout ready ${t.date(item.order.payoutReadyAt, { year: "numeric", month: "numeric", day: "numeric" })}` : ""}</p>
      <p>{t("Commission")}{" "}{t.money(Number(item.marketplaceFee))}{" "}{t("· Earnings")}{" "}{t.money(Number(item.vendorEarnings))}</p>
    </article>)}</div>}
    <h2 id="payouts" style={{ marginTop: 28 }}>{t("Transfers")}</h2>
    {!payouts.length ? <div className="empty-state">{t("No vendor transfers yet.")}</div> : <div style={{ display: "grid", gap: 10 }}>{payouts.map((payout) => <article className="portal-card" key={payout.id}>
      <strong>{t.money(Number(payout.amount))}</strong><p>{t("Order")}{" "}{payout.orderId} · {t.status(payout.status, payout.status.toLowerCase())}{" "}{t("· Transfer")}{" "}{payout.transferStatus.toLowerCase()} · {t.date(payout.createdAt, { year: "numeric", month: "numeric", day: "numeric" })}</p>
      <p>{t("Attempt count")}{" "}{t.num(payout.attemptCount)}{payout.lastAttemptAt ? ` · Last attempt ${t.date(payout.lastAttemptAt, { dateStyle: "short", timeStyle: "medium" })}` : ""}{payout.failureReason ? ` · ${payout.failureReason}` : ""}</p>
      {payout.attempts.map((attempt) => <p key={attempt.id}>{t("Attempt")}{" "}{t.num(attempt.attemptNumber)} · {t.status(attempt.status)}{attempt.stripeTransferId ? ` · ${attempt.stripeTransferId}` : ""}{attempt.failureReason ? ` · ${attempt.failureReason}` : ""}</p>)}
    </article>)}</div>}
    <h2>{t("Refund history")}</h2>
    {!caseHistory.length ? <div className="empty-state">{t("No vendor return or refund history.")}</div> : caseHistory.map((item) => <article className="portal-card" key={item.id}>
      <p>{item.order.orderNumber} · {item.requestType.toLowerCase()} · {t.status(item.status, item.status.replaceAll("_", " "))}</p>
      {item.refunds.map((refund, index) => <p key={`${item.id}-refund-${index}`}>{t.money(Number(refund.amount))} · {t.status(refund.status)}</p>)}
    </article>)}
    <h2>{t("Delivery dispute history")}</h2>
    {!disputes.length ? <div className="empty-state">{t("No delivery disputes involving your orders.")}</div> : disputes.map((item) => <article className="portal-card" key={item.id}>
      <p>{item.order.orderNumber} · {t.status(item.reason, item.reason.replaceAll("_", " "))} · {t.status(item.status, item.status.replaceAll("_", " "))}</p>
      {item.refundRecord && <p>{t("Refund")}{" "}{t.money(Number(item.refundRecord.amount))} · {t.status(item.refundRecord.status)}</p>}
      {item.resolution && <p>{item.resolution}</p>}
    </article>)}
    <h2>{t("Stripe bank payout history")}</h2>
    {!bankPayouts.length ? <div className="empty-state">{t("Stripe bank payouts will appear here after Connect activity.")}</div> : bankPayouts.map((payout) => <article className="portal-card" key={payout.id}>
      <p>{t.money(Number(payout.amount))} · {t.status(payout.status)} · {(payout.arrivalDate ? t.date(payout.arrivalDate) : null) ?? t("Arrival date pending")}</p>
      {payout.failureMessage && <p className="form-error">{payout.failureMessage}</p>}
    </article>)}
  </main>;
}
