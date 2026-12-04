import { AffiliatePayoutAction } from "@/components/AffiliatePayoutAction";
import { PortalNavigation } from "@/components/PortalNavigation";
import type { AffiliateStripeClient } from "@/lib/affiliate-payout";
import { reconcileAffiliatePayouts } from "@/lib/affiliate-payout";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { formatCurrency } from "@/lib/currency";
import { getT } from "@/lib/i18n/server";
import type { Translate } from "@/lib/i18n/translate";

const money = (t: Translate, value: { toFixed(digits: number): string }) => t.money(Number(value.toFixed(2)));
const date = (value: Date | null) => (value ? value.toISOString().slice(0, 16).replace("T", " ") + " UTC" : "—");

export default async function AdminAffiliatePayoutsPage() {
  const t = await getT();
  // Payout Management: Master Admin only.
  await requireAdmin({ owner: true });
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
    <h1>{t("Affiliate payouts")}</h1>
    <PortalNavigation type="admin" />
    <p className="notice">{t("Approved earnings are transferred to affiliate Stripe Connect accounts (minimum payout after any refund recovery). Automatic runs require AFFILIATE_AUTO_PAYOUTS=true; otherwise use the Pay buttons.")}</p>

    <h2>{t("Reconciliation")}</h2>
    <p>{t("Checked")}{" "}{date(report.checkedAt)}. {report.ok ? t("Wallets, ledger and Stripe transfers agree.") : `${report.issues.length} issue(s) need review.`}{stripe ? "" : t(" Stripe is not configured, so transfers were not checked.")}</p>
    {report.issues.map((issue, index) => <article className="portal-card" key={`${issue.kind}-${index}`}>
      <strong>{t.status(issue.kind)}</strong>
      <p>{issue.message}</p>
      <p className="muted">{[issue.affiliateId && `Affiliate ${issue.affiliateId}`, issue.payoutId && `Payout ${issue.payoutId}`, issue.earningId && `Earning ${issue.earningId}`].filter(Boolean).join(" · ")}</p>
      {issue.kind === "PAYOUT_HOLD" && issue.affiliateId && <AffiliatePayoutAction action="release-hold" affiliateId={issue.affiliateId} label={t("Release hold")} confirm={t("Release the payout hold for this affiliate?")} />}
    </article>)}

    <h2>{t("Affiliate balances")}</h2>
    {wallets.length === 0 ? <p>{t("No affiliate wallets.")}</p> : wallets.map((wallet) => <article className="portal-card" key={wallet.affiliateId}>
      <h3>{wallet.affiliate.name ?? wallet.affiliate.email ?? wallet.affiliateId}</h3>
      <p>{t("Pending")}{" "}{money(t, wallet.pendingBalance)}{" "}{t("· Approved")}{" "}{money(t, wallet.approvedBalance)}{" "}{t("· Processing")}{" "}{money(t, wallet.processingBalance)}{" "}{t("· Paid")}{" "}{money(t, wallet.paidBalance)}{" "}{t("· Refund recovery owed")}{" "}{money(t, wallet.recoveryBalance)}{wallet.payoutHold ? t(" · ON HOLD") : ""}</p>
      {wallet.approvedBalance.greaterThan(0) && <AffiliatePayoutAction action="pay" affiliateId={wallet.affiliateId} label={t("Pay approved earnings")} confirm={t("Transfer this affiliate's approved earnings to Stripe now?")} />}
      {wallet.payoutHold && <AffiliatePayoutAction action="release-hold" affiliateId={wallet.affiliateId} label={t("Release hold")} confirm={t("Release the payout hold for this affiliate?")} />}
    </article>)}

    <h2>{t("Payout history")}</h2>
    {payouts.length === 0 ? <p>{t("No affiliate payouts yet.")}</p> : payouts.map((payout) => <article className="portal-card" key={payout.id}>
      <h3>{t.status(payout.status)} · {money(t, payout.amount)}{payout.recoveryApplied.greaterThan(0) ? ` (gross ${money(t, payout.grossAmount)}, recovery ${money(t, payout.recoveryApplied)})` : ""}</h3>
      <p>{payout.affiliate.name ?? payout.affiliate.email ?? payout.affiliateId}{" "}{t("· Transfer")}{" "}{payout.stripeTransferId ?? "—"}{" "}{t("· Created")}{" "}{date(payout.createdAt)}{" "}{t("· Paid")}{" "}{date(payout.paidAt)}{" "}{t("· Attempts")}{" "}{t.num(payout.attemptCount)}{payout.outcomeUnknown ? t(" · OUTCOME UNKNOWN") : ""}</p>
      {payout.failureReason && <p className="form-error">{payout.failureReason}</p>}
      <ul>{payout.events.map((event) => <li key={event.id}>{date(event.createdAt)} {t.status(event.type)}: {event.message}</li>)}</ul>
      {payout.status === "PROCESSING" && <>
        <AffiliatePayoutAction action="retry" payoutId={payout.id} label={t("Retry transfer")} confirm={t("Retry this payout? The same Stripe idempotency key is reused, so duplicates are prevented.")} />{" "}
        <AffiliatePayoutAction action="resolve" payoutId={payout.id} label={t("Resolve from Stripe")} confirm={t("Settle this payout from Stripe's records, or release the earnings if no transfer exists?")} />
      </>}
    </article>)}
  </main>;
}
