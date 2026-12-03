import { AffiliatePayoutAction } from "@/components/AffiliatePayoutAction";
import { PortalNavigation } from "@/components/PortalNavigation";
import type { AffiliateStripeClient } from "@/lib/affiliate-payout";
import { reconcileAffiliatePayouts } from "@/lib/affiliate-payout";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { formatCurrency } from "@/lib/currency";

const money = (value: { toFixed(digits: number): string }) => formatCurrency(Number(value.toFixed(2)));
const date = (value: Date | null) => (value ? value.toISOString().slice(0, 16).replace("T", " ") + " UTC" : "—");

export default async function AdminAffiliatePayoutsPage() {
  await requireAdmin();
  let stripe: AffiliateStripeClient | undefined;
  try {
    stripe = getStripe() as unknown as AffiliateStripeClient;
  } catch {
    stripe = undefined;
  }
  const [payouts, wallets, report] = await Promise.all([
    prisma.affiliatePayout.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      include: { affiliate: { select: { name: true, email: true } }, events: { orderBy: { createdAt: "desc" }, take: 3 } }
    }),
    prisma.affiliateWallet.findMany({
      orderBy: { updatedAt: "desc" },
      take: 100,
      include: { affiliate: { select: { name: true, email: true } } }
    }),
    reconcileAffiliatePayouts(prisma, stripe)
  ]);
  return <main className="subpage">
    <h1>Affiliate payouts</h1>
    <PortalNavigation type="admin" />
    <p className="notice">Approved earnings are transferred to affiliate Stripe Connect accounts (minimum payout after any refund recovery). Automatic runs require AFFILIATE_AUTO_PAYOUTS=true; otherwise use the Pay buttons.</p>

    <h2>Reconciliation</h2>
    <p>Checked {date(report.checkedAt)}. {report.ok ? "Wallets, ledger and Stripe transfers agree." : `${report.issues.length} issue(s) need review.`}{stripe ? "" : " Stripe is not configured, so transfers were not checked."}</p>
    {report.issues.map((issue, index) => <article className="portal-card" key={`${issue.kind}-${index}`}>
      <strong>{issue.kind}</strong>
      <p>{issue.message}</p>
      <p className="muted">{[issue.affiliateId && `Affiliate ${issue.affiliateId}`, issue.payoutId && `Payout ${issue.payoutId}`, issue.earningId && `Earning ${issue.earningId}`].filter(Boolean).join(" · ")}</p>
      {issue.kind === "PAYOUT_HOLD" && issue.affiliateId && <AffiliatePayoutAction action="release-hold" affiliateId={issue.affiliateId} label="Release hold" confirm="Release the payout hold for this affiliate?" />}
    </article>)}

    <h2>Affiliate balances</h2>
    {wallets.length === 0 ? <p>No affiliate wallets.</p> : wallets.map((wallet) => <article className="portal-card" key={wallet.affiliateId}>
      <h3>{wallet.affiliate.name ?? wallet.affiliate.email ?? wallet.affiliateId}</h3>
      <p>Pending {money(wallet.pendingBalance)} · Approved {money(wallet.approvedBalance)} · Processing {money(wallet.processingBalance)} · Paid {money(wallet.paidBalance)} · Refund recovery owed {money(wallet.recoveryBalance)}{wallet.payoutHold ? " · ON HOLD" : ""}</p>
      {wallet.approvedBalance.greaterThan(0) && <AffiliatePayoutAction action="pay" affiliateId={wallet.affiliateId} label="Pay approved earnings" confirm="Transfer this affiliate's approved earnings to Stripe now?" />}
      {wallet.payoutHold && <AffiliatePayoutAction action="release-hold" affiliateId={wallet.affiliateId} label="Release hold" confirm="Release the payout hold for this affiliate?" />}
    </article>)}

    <h2>Payout history</h2>
    {payouts.length === 0 ? <p>No affiliate payouts yet.</p> : payouts.map((payout) => <article className="portal-card" key={payout.id}>
      <h3>{payout.status} · {money(payout.amount)}{payout.recoveryApplied.greaterThan(0) ? ` (gross ${money(payout.grossAmount)}, recovery ${money(payout.recoveryApplied)})` : ""}</h3>
      <p>{payout.affiliate.name ?? payout.affiliate.email ?? payout.affiliateId} · Transfer {payout.stripeTransferId ?? "—"} · Created {date(payout.createdAt)} · Paid {date(payout.paidAt)} · Attempts {payout.attemptCount}{payout.outcomeUnknown ? " · OUTCOME UNKNOWN" : ""}</p>
      {payout.failureReason && <p className="form-error">{payout.failureReason}</p>}
      <ul>{payout.events.map((event) => <li key={event.id}>{date(event.createdAt)} {event.type}: {event.message}</li>)}</ul>
      {payout.status === "PROCESSING" && <>
        <AffiliatePayoutAction action="retry" payoutId={payout.id} label="Retry transfer" confirm="Retry this payout? The same Stripe idempotency key is reused, so duplicates are prevented." />{" "}
        <AffiliatePayoutAction action="resolve" payoutId={payout.id} label="Resolve from Stripe" confirm="Settle this payout from Stripe's records, or release the earnings if no transfer exists?" />
      </>}
    </article>)}
  </main>;
}
