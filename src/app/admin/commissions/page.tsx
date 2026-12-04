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
import { getT } from "@/lib/i18n/server";

export default async function AdminCommissionsPage() {
  const t = await getT();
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Marketplace settings")}</h1>
    <PortalNavigation type="admin" />
    <div className="portal-grid">
      <article className="portal-card"><p>{t("Current rate")}</p><strong>{t.num(rate)}%</strong></article>
      <article className="portal-card"><p>{t("Fees on paid orders")}</p><strong>{t.money(Number(fees._sum.marketplaceFee ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Vendor transfers")}</p><strong>{t.money(Number(payouts._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Held vendor funds")}</p><strong>{t.money(Number(heldFunds._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Refunded")}</p><strong>{t.money(Number(refundTotals._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Commission reversed")}</p><strong>{t.money(Math.abs(Number(reversedCommissions._sum.amount ?? 0)))}</strong></article>
      <article className="portal-card"><p>{t("Open delivery disputes")}</p><strong>{t.num(openDisputes)}</strong></article>
      <article className="portal-card"><p>{t("Vendor recovery balances")}</p><strong>{t.money(Number(recoveryTotals._sum.recoveryBalance ?? 0))}</strong></article>
    </div>
    <h2 style={{ marginTop: 26 }}>{t("Global marketplace commission")}</h2>
    <p className="subpage-lead">{t("This rate is applied automatically to vendor product sales at checkout.")}</p>
    {/* Payment Settings: only the Master Admin can change the rate. */}
    {master ? <div style={{ maxWidth: 580, marginTop: 24 }}><CommissionForm rate={rate} /></div> : <p className="notice">{t("Only the Master Admin can change the commission rate.")}</p>}
    <ReturnPolicyForm policy={returnPolicy} />
    {/* Payout Management: Master Admin only. */}
    {master && <>
    <h2>{t("Payout status summary")}</h2>
    <div className="portal-grid">{payoutStats.map((item) => <article className="portal-card" key={item.status}><p>{t.status(item.status, item.status.replaceAll("_", " "))}</p><strong>{t.money(Number(item._sum.amount ?? 0))}</strong></article>)}</div>
    <h2>{t("Wallet reconciliation errors")}</h2>
    {!walletErrors.length ? <div className="empty-state">{t("No payout wallet reconciliation errors.")}</div> :
      <div className="return-case-list">{walletErrors.map((payout) => <article className="portal-card" key={payout.id}>
        <h3>{payout.order.orderNumber} · {payout.vendor.name}</h3>
        <p>{t("Held payout")}{" "}{t.money(Number(payout.amount))}</p>
        {/* Reconciling a payout is Payout Management: Master Admin only. */}
        {master && <PayoutWalletReconciliation payoutId={payout.id} />}
      </article>)}</div>}
    <h2>{t("Failed Connect transfers and retries")}</h2>
    {!failedTransfers.length ? <div className="empty-state">{t("No failed Connect transfers.")}</div> : failedTransfers.map((payout) => <article className="portal-card" key={payout.id}>
      <h3>{payout.order.orderNumber} · {payout.vendor.name} · {t.money(Number(payout.amount))}</h3>
      <p>{payout.failureReason ?? t("No Stripe failure details.")} · {t.num(payout.attemptCount)}{" "}{t("attempts")}</p>
      {payout.attempts.map((attempt) => <p key={attempt.id}>{t("Attempt")}{" "}{t.num(attempt.attemptNumber)} · {t.status(attempt.status)} · {t.date(attempt.createdAt, { dateStyle: "short", timeStyle: "medium" })}{attempt.failureReason ? ` · ${attempt.failureReason}` : ""}</p>)}
    </article>)}
    <h2>{t("Failed bank payouts")}</h2>
    {!failedBankPayouts.length ? <div className="empty-state">{t("No failed connected-account bank payouts.")}</div> : failedBankPayouts.map((payout) => <article className="portal-card" key={payout.id}>
      <p>{payout.vendor?.name ?? t("Unknown vendor")} · {t.money(Number(payout.amount))} · {payout.failureCode ?? t("failed")} · {payout.failureMessage ?? ""}</p>
    </article>)}
    </>}
  </main>;
}
