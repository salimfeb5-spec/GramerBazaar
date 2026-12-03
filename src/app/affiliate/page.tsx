import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { AffiliateLinkCreator } from "@/components/AffiliateLinkCreator";
import { getAffiliateRevenueSummary } from "@/lib/affiliate-revenue";
import { AffiliateStripeAccount } from "@/components/AffiliateStripeAccount";
import { formatCurrency } from "@/lib/currency";

export default async function AffiliatePage() {
  const session = await auth();
  if (!session?.user?.id) return <main className="subpage">
    <h1>Affiliate accounts</h1>
    <p>Qualifying new Stripe orders can accrue affiliate earnings. Approved earnings are paid to your connected Stripe account.</p>
    <Link className="button-primary" href="/affiliate/register">Register</Link>{" "}
    <Link className="button-outline" href="/login?callbackUrl=%2Faffiliate">Sign in</Link>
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
    <h1>Affiliate account</h1>
    <p>{session.user.name ?? session.user.email}</p>
    <p className="notice">Links count visits, including automated visits. Qualifying new Stripe orders can accrue affiliate earnings; approved earnings are paid to your connected Stripe account.</p>
    <Link className="button-outline" href="/account/profile">Profile settings</Link> <Link className="button-outline" href="/account/security">Security</Link>
    <AffiliateStripeAccount connected={Boolean(payoutAccount)} ready={Boolean(payoutAccount?.detailsSubmitted && payoutAccount.payoutsEnabled && payoutAccount.transfersEnabled)} />
    <h2>Affiliate earnings</h2>
    <p>Paid is the gross amount settled to you; recovery is owed from refunds of previously paid earnings and is deducted from your next payout.</p>
    <section aria-label="Affiliate wallet balances" className="portal-grid">
      <article className="portal-card"><p>Pending</p><strong>{formatCurrency(Number(wallet?.pendingBalance ?? 0))}</strong></article>
      <article className="portal-card"><p>Approved</p><strong>{formatCurrency(Number(wallet?.approvedBalance ?? 0))}</strong></article>
      <article className="portal-card"><p>Processing</p><strong>{formatCurrency(Number(wallet?.processingBalance ?? 0))}</strong></article>
      <article className="portal-card"><p>Paid</p><strong>{formatCurrency(Number(wallet?.paidBalance ?? 0))}</strong></article>
      <article className="portal-card"><p>Recovery owed</p><strong>{formatCurrency(Number(wallet?.recoveryBalance ?? 0))}</strong></article>
    </section>
    <h3>Payout history</h3>
    {!payouts.length ? <p>No payouts yet.</p> : payouts.map((payout) => <article className="portal-card" key={payout.id}>
      <h4>{payout.status} · {formatCurrency(Number(payout.amount))}</h4>
      <p>Earnings {formatCurrency(Number(payout.grossAmount))}{payout.recoveryApplied.greaterThan(0) ? ` · refund recovery −${payout.recoveryApplied.toFixed(2)}` : ""} · Transfer {payout.stripeTransferId ?? "none"}</p>
      <p>Created {payout.createdAt.toISOString().slice(0, 10)}{payout.paidAt ? ` · Paid ${payout.paidAt.toISOString().slice(0, 10)}` : ""}</p>
    </article>)}
    <h3>Earning history</h3>
    <p>Showing up to 100 recent earnings. Reversed amounts include refunds; a partially reversed earning keeps its current status.</p>
    {!earnings.length ? <p>No affiliate earnings yet.</p> : earnings.map((earning) => <article className="portal-card" key={earning.id}>
      <h4>{earning.orderItem.productName}</h4>
      <p>Order {earning.orderItem.order.orderNumber} · {earning.status}</p>
      <p>{earning.orderItem.order.currency} {earning.amount.toFixed(2)} accrued · {earning.reversedAmount.toFixed(2)} reversed</p>
      <p><time dateTime={earning.createdAt.toISOString()}>{earning.createdAt.toISOString().slice(0, 10)}</time></p>
    </article>)}
    <section aria-label="Referral link statistics" className="portal-grid">
      <article className="portal-card"><p>Total links</p><strong>{statistics._count._all}</strong></article>
      <article className="portal-card"><p>Total recorded visits</p><strong>{statistics._sum.clicks ?? 0}</strong></article>
    </section>
    <p>Visit counts include repeat and automated requests. They are not verified visitors, orders, or earnings.</p>
    <a className="button-outline" href="/api/affiliate/report">Download link report (CSV)</a>
    <h2>Attributed gross sales</h2>
    <p>Paid and fully refunded orders are included. Amounts are product sales before refunds, not affiliate earnings or amounts eligible for payout.</p>
    {revenue.length === 0 ? <p>No paid attributed sales.</p> : revenue.map((row) => <article className="portal-card" key={row.currency}>
      <p>{row.orders.toString()} orders · {row.items.toString()} items · {row.currency} {row.gross} gross</p>
    </article>)}
    <a className="button-outline" href="/api/affiliate/revenue-report">Download gross sales report (CSV)</a>
    <AffiliateLinkCreator products={products.map((product) => ({ id: product.id, label: `${product.name} · ${product.vendor?.name ?? "Seller"}` }))} vendors={vendors.map((vendor) => ({ id: vendor.id, label: vendor.name }))} />
    <h2>Your referral links</h2>
    <p>Showing your latest 100 links. Copy a link address to share it.</p>
    {!links.length ? <p>No links created yet.</p> : links.map((link) => <article className="portal-card" key={link.id}>
      <h3>{link.product?.name ?? link.vendor?.name}</h3>
      <p><Link href={`/r/${link.code}`}>/r/{link.code}</Link></p>
      <p>{link.clicks} visits</p>
    </article>)}
  </main>;
}
