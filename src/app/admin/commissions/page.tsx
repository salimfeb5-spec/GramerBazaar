import { CommissionForm } from "@/components/CommissionForm";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { getCommissionRate } from "@/lib/commission";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { getReturnRefundPolicy } from "@/lib/return-policy";
import { ReturnPolicyForm } from "@/components/ReturnPolicyForm";
import { PayoutWalletReconciliation } from "@/components/PayoutWalletReconciliation";
import { isOwnerRole } from "@/lib/admin-roles";

export default async function AdminCommissionsPage() {
  const session = await requireAdmin();
  const master = isOwnerRole(session.user.role);
  const [rate, fees, payouts, returnPolicy, heldFunds, payoutStats, refundTotals, reversedCommissions, openDisputes, walletErrors, failedTransfers, recoveryTotals, failedBankPayouts] = await Promise.all([
    getCommissionRate(),
    prisma.orderItem.aggregate({ where: { order: { paymentStatus: "PAID" } }, _sum: { marketplaceFee: true } }),
    prisma.vendorPayout.aggregate({ where: { status: "TRANSFERRED" }, _sum: { amount: true } }),
    getReturnRefundPolicy(),
    prisma.vendorPayout.aggregate({ where: { status: { in: ["HELD", "READY", "FAILED", "WALLET_ERROR"] } }, _sum: { amount: true } }),
    prisma.vendorPayout.groupBy({ by: ["status"], _sum: { amount: true } }),
    prisma.stripeRefundRecord.aggregate({ where: { status: "succeeded" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "MARKETPLACE", type: "COMMISSION_REVERSAL" }, _sum: { amount: true } }),
    prisma.deliveryDispute.count({ where: { status: { in: ["OPEN", "MANUAL_REVIEW"] } } }),
    prisma.vendorPayout.findMany({
      where: { status: "WALLET_ERROR" },
      include: { order: { select: { orderNumber: true } }, vendor: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
      take: 100
    }),
    prisma.vendorPayout.findMany({
      where: { status: "FAILED" },
      include: { order: { select: { orderNumber: true } }, vendor: { select: { name: true } }, attempts: { orderBy: { attemptNumber: "desc" } } },
      orderBy: { lastAttemptAt: "desc" },
      take: 100
    }),
    prisma.vendorWallet.aggregate({ _sum: { recoveryBalance: true } }),
    prisma.stripeBankPayout.findMany({
      where: { status: "failed" },
      include: { vendor: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100
    })
  ]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace operations</span>
    <h1>Marketplace settings</h1>
    <PortalNavigation type="admin" />
    <div className="portal-grid">
      <article className="portal-card"><p>Current rate</p><strong>{rate}%</strong></article>
      <article className="portal-card"><p>Fees on paid orders</p><strong>{formatCurrency(Number(fees._sum.marketplaceFee ?? 0))}</strong></article>
      <article className="portal-card"><p>Vendor transfers</p><strong>{formatCurrency(Number(payouts._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>Held vendor funds</p><strong>{formatCurrency(Number(heldFunds._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>Refunded</p><strong>{formatCurrency(Number(refundTotals._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>Commission reversed</p><strong>{formatCurrency(Math.abs(Number(reversedCommissions._sum.amount ?? 0)))}</strong></article>
      <article className="portal-card"><p>Open delivery disputes</p><strong>{openDisputes}</strong></article>
      <article className="portal-card"><p>Vendor recovery balances</p><strong>{formatCurrency(Number(recoveryTotals._sum.recoveryBalance ?? 0))}</strong></article>
    </div>
    <h2 style={{ marginTop: 26 }}>Global marketplace commission</h2>
    <p className="subpage-lead">This rate is applied automatically to vendor product sales at checkout.</p>
    <div style={{ maxWidth: 580, marginTop: 24 }}><CommissionForm rate={rate} /></div>
    <ReturnPolicyForm policy={returnPolicy} />
    <h2>Payout status summary</h2>
    <div className="portal-grid">{payoutStats.map((item) => <article className="portal-card" key={item.status}><p>{item.status.replaceAll("_", " ")}</p><strong>{formatCurrency(Number(item._sum.amount ?? 0))}</strong></article>)}</div>
    <h2>Wallet reconciliation errors</h2>
    {!walletErrors.length ? <div className="empty-state">No payout wallet reconciliation errors.</div> :
      <div className="return-case-list">{walletErrors.map((payout) => <article className="portal-card" key={payout.id}>
        <h3>{payout.order.orderNumber} · {payout.vendor.name}</h3>
        <p>Held payout {formatCurrency(Number(payout.amount))}</p>
        {/* Reconciling a payout is Payout Management: Master Admin only. */}
        {master && <PayoutWalletReconciliation payoutId={payout.id} />}
      </article>)}</div>}
    <h2>Failed Connect transfers and retries</h2>
    {!failedTransfers.length ? <div className="empty-state">No failed Connect transfers.</div> : failedTransfers.map((payout) => <article className="portal-card" key={payout.id}>
      <h3>{payout.order.orderNumber} · {payout.vendor.name} · {formatCurrency(Number(payout.amount))}</h3>
      <p>{payout.failureReason ?? "No Stripe failure details."} · {payout.attemptCount} attempts</p>
      {payout.attempts.map((attempt) => <p key={attempt.id}>Attempt {attempt.attemptNumber} · {attempt.status} · {attempt.createdAt.toLocaleString()}{attempt.failureReason ? ` · ${attempt.failureReason}` : ""}</p>)}
    </article>)}
    <h2>Failed bank payouts</h2>
    {!failedBankPayouts.length ? <div className="empty-state">No failed connected-account bank payouts.</div> : failedBankPayouts.map((payout) => <article className="portal-card" key={payout.id}>
      <p>{payout.vendor?.name ?? "Unknown vendor"} · {formatCurrency(Number(payout.amount))} · {payout.failureCode ?? "failed"} · {payout.failureMessage ?? ""}</p>
    </article>)}
  </main>;
}
