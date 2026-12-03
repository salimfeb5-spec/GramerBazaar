import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { AffiliateLinkCreator } from "@/components/AffiliateLinkCreator";
import { getAffiliateRevenueSummary } from "@/lib/affiliate-revenue";
import { AffiliateStripeAccount } from "@/components/AffiliateStripeAccount";
import { formatCurrency } from "@/lib/currency";
import { getT } from "@/lib/i18n/server";

export default async function AffiliatePage() {
  const t = await getT();
  const session = await auth();
  if (!session?.user?.id) return <main className="subpage">
    <h1>{t("Affiliate accounts")}</h1>
    <p>{t("Qualifying new Stripe orders can accrue affiliate earnings. Approved earnings are paid to your connected Stripe account.")}</p>
    <Link className="button-primary" href="/affiliate/register">{t("Register")}</Link>{" "}
    <Link className="button-outline" href="/login?callbackUrl=%2Faffiliate">{t("Sign in")}</Link>
  </main>;
  if (session.user.role !== "AFFILIATE") redirect("/account");
  const [products, vendors, links, statistics, revenue, payoutAccount, wallet, earnings, payouts] = await Promise.all([
    prisma.product.findMany({
      where: { isActive: true, isApproved: true, status: "ACTIVE", vendor: { isApproved: true, affiliateProgramEnabled: true } },
      select: { id: true, name: true, vendor: { select: { name: true } } },
      orderBy: { name: "asc" }, take: 100
    }),
    prisma.vendor.findMany({
      where: { isApproved: true, affiliateProgramEnabled: true },
      select: { id: true, name: true }, orderBy: { name: "asc" }, take: 100
    }),
    prisma.affiliateLink.findMany({
      where: { userId: session.user.id },
      select: { id: true, code: true, clicks: true, product: { select: { name: true } }, vendor: { select: { name: true } } },
      orderBy: { createdAt: "desc" }, take: 100
    }),
    prisma.affiliateLink.aggregate({
      where: { userId: session.user.id },
      _count: { _all: true },
      _sum: { clicks: true }
    }),
    getAffiliateRevenueSummary(prisma, session.user.id),
    prisma.affiliatePayoutAccount.findUnique({ where: { userId: session.user.id }, select: { detailsSubmitted: true, payoutsEnabled: true, transfersEnabled: true } }),
    prisma.affiliateWallet.findUnique({
      where: { affiliateId: session.user.id },
      select: { pendingBalance: true, approvedBalance: true, processingBalance: true, paidBalance: true, recoveryBalance: true }
    }),
    prisma.affiliateEarning.findMany({
      where: { affiliateId: session.user.id },
      select: {
        id: true, status: true, amount: true, reversedAmount: true, createdAt: true,
        orderItem: { select: { productName: true, order: { select: { orderNumber: true, currency: true } } } }
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100
    }),
    prisma.affiliatePayout.findMany({
      where: { affiliateId: session.user.id },
      select: { id: true, status: true, amount: true, grossAmount: true, recoveryApplied: true, stripeTransferId: true, createdAt: true, paidAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50
    })
  ]);
  if (!wallet && earnings.length) throw new Error("Affiliate earnings exist without a wallet; accounting reconciliation is required.");
  return <main className="subpage">
    <h1>{t("Affiliate account")}</h1>
    <p>{session.user.name ?? session.user.email}</p>
    <p className="notice">{t("Links count visits, including automated visits. Qualifying new Stripe orders can accrue affiliate earnings; approved earnings are paid to your connected Stripe account.")}</p>
    <Link className="button-outline" href="/account/profile">{t("Profile settings")}</Link> <Link className="button-outline" href="/account/security">{t("Security")}</Link>
    <AffiliateStripeAccount connected={Boolean(payoutAccount)} ready={Boolean(payoutAccount?.detailsSubmitted && payoutAccount.payoutsEnabled && payoutAccount.transfersEnabled)} />
    <h2>{t("Affiliate earnings")}</h2>
    <p>{t("Paid is the gross amount settled to you; recovery is owed from refunds of previously paid earnings and is deducted from your next payout.")}</p>
    <section aria-label={t("Affiliate wallet balances")} className="portal-grid">
      <article className="portal-card"><p>{t("Pending")}</p><strong>{t.money(Number(wallet?.pendingBalance ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Approved")}</p><strong>{t.money(Number(wallet?.approvedBalance ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Processing")}</p><strong>{t.money(Number(wallet?.processingBalance ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Paid")}</p><strong>{t.money(Number(wallet?.paidBalance ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Recovery owed")}</p><strong>{t.money(Number(wallet?.recoveryBalance ?? 0))}</strong></article>
    </section>
    <h3>{t("Payout history")}</h3>
    {!payouts.length ? <p>{t("No payouts yet.")}</p> : payouts.map((payout) => <article className="portal-card" key={payout.id}>
      <h4>{t.status(payout.status)} · {t.money(Number(payout.amount))}</h4>
      <p>{t("Earnings")}{" "}{t.money(Number(payout.grossAmount))}{payout.recoveryApplied.greaterThan(0) ? ` · refund recovery −${payout.recoveryApplied.toFixed(2)}` : ""}{" "}{t("· Transfer")}{" "}{payout.stripeTransferId ?? t("none")}</p>
      <p>{t("Created")}{" "}{payout.createdAt.toISOString().slice(0, 10)}{payout.paidAt ? ` · Paid ${payout.paidAt.toISOString().slice(0, 10)}` : ""}</p>
    </article>)}
    <h3>{t("Earning history")}</h3>
    <p>{t("Showing up to 100 recent earnings. Reversed amounts include refunds; a partially reversed earning keeps its current status.")}</p>
    {!earnings.length ? <p>{t("No affiliate earnings yet.")}</p> : earnings.map((earning) => <article className="portal-card" key={earning.id}>
      <h4>{earning.orderItem.productName}</h4>
      <p>{t("Order")}{" "}{earning.orderItem.order.orderNumber} · {t.status(earning.status)}</p>
      <p>{earning.orderItem.order.currency} {t.digits(earning.amount.toFixed(2))}{" "}{t("accrued ·")}{" "}{t.digits(earning.reversedAmount.toFixed(2))}{" "}{t("reversed")}</p>
      <p><time dateTime={earning.createdAt.toISOString()}>{earning.createdAt.toISOString().slice(0, 10)}</time></p>
    </article>)}
    <section aria-label={t("Referral link statistics")} className="portal-grid">
      <article className="portal-card"><p>{t("Total links")}</p><strong>{t.num(statistics._count._all)}</strong></article>
      <article className="portal-card"><p>{t("Total recorded visits")}</p><strong>{t.num(statistics._sum.clicks ?? 0)}</strong></article>
    </section>
    <p>{t("Visit counts include repeat and automated requests. They are not verified visitors, orders, or earnings.")}</p>
    <a className="button-outline" href="/api/affiliate/report">{t("Download link report (CSV)")}</a>
    <h2>{t("Attributed gross sales")}</h2>
    <p>{t("Paid and fully refunded orders are included. Amounts are product sales before refunds, not affiliate earnings or amounts eligible for payout.")}</p>
    {revenue.length === 0 ? <p>{t("No paid attributed sales.")}</p> : revenue.map((row) => <article className="portal-card" key={row.currency}>
      <p>{row.orders.toString()}{" "}{t("orders ·")}{" "}{row.items.toString()}{" "}{t("items ·")}{" "}{row.currency} {row.gross}{" "}{t("gross")}</p>
    </article>)}
    <a className="button-outline" href="/api/affiliate/revenue-report">{t("Download gross sales report (CSV)")}</a>
    <AffiliateLinkCreator products={products.map((product) => ({ id: product.id, label: `${product.name} · ${product.vendor?.name ?? "Seller"}` }))} vendors={vendors.map((vendor) => ({ id: vendor.id, label: vendor.name }))} />
    <h2>{t("Your referral links")}</h2>
    <p>{t("Showing your latest 100 links. Copy a link address to share it.")}</p>
    {!links.length ? <p>{t("No links created yet.")}</p> : links.map((link) => <article className="portal-card" key={link.id}>
      <h3>{link.product?.name ?? link.vendor?.name}</h3>
      <p><Link href={`/r/${link.code}`}>/r/{link.code}</Link></p>
      <p>{t.num(link.clicks)}{" "}{t("visits")}</p>
    </article>)}
  </main>;
}
