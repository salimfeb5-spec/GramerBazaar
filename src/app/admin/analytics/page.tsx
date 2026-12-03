import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import Link from "next/link";
import { BarChart } from "@/components/BarChart";
import { analyticsSeries, analyticsSummary, parseRange, rangeStart, RANGES, topProductsAndVendors, trafficSources } from "@/lib/analytics-report";

export const dynamic = "force-dynamic";

export default async function AdminAnalyticsPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  await requireAdmin();
  const range = parseRange((await searchParams).range);
  const start = rangeStart(range);
  const [summary, series, sources, top] = await Promise.all([
    analyticsSummary(start),
    analyticsSeries(start, range === "today"),
    trafficSources(start),
    topProductsAndVendors(start)
  ]);
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
  const [users, vendors, products, orders, paidOrders, paidFees, commissionReversals, refunds, vendorEarnings, vendorRefunds, vendorReplacementCosts, payouts] = await Promise.all([
    prisma.user.count(),
    prisma.vendor.count(),
    prisma.product.count(),
    prisma.order.count(),
    prisma.order.aggregate({ where: { paymentStatus: "PAID" }, _sum: { total: true } }),
    prisma.orderItem.aggregate({ where: { order: { paymentStatus: "PAID" } }, _sum: { marketplaceFee: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "MARKETPLACE", type: "COMMISSION_REVERSAL" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "MARKETPLACE", type: { in: ["REFUND", "PARTIAL_REFUND"] } }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "VENDOR", type: "SALE" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "VENDOR", type: "REFUND" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "VENDOR", type: "REPLACEMENT" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "MARKETPLACE", type: "PAYOUT" }, _sum: { amount: true } })
  ]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace operations</span>
    <h1>Marketplace analytics</h1>
    <PortalNavigation type="admin" />
    <nav aria-label="Date range" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
      {Object.entries(RANGES).map(([key, label]) => <Link key={key} href={`/admin/analytics?range=${key}`} className={key === range ? "button-primary" : "button-outline"} aria-current={key === range ? "page" : undefined}>{label}</Link>)}
      <Link className="button-link" href="/admin/marketing">Marketing dashboard →</Link>
    </nav>
    <h2>Website analytics ({RANGES[range]})</h2>
    <p>First-party data stored by GramerBazaar (no Google Analytics / Facebook Pixel). Visitors who chose “Necessary only” or send Global Privacy Control are not counted. Times are UTC.</p>
    <div className="portal-grid">
      {[
        ["Total visitors (visits)", summary.visits.toLocaleString()],
        ["Unique visitors", summary.visitors.toLocaleString()],
        ["Returning visitors", summary.returningVisitors.toLocaleString()],
        ["Page views", summary.pageViews.toLocaleString()],
        ["Product views", `${summary.productViews.toLocaleString()} (${summary.productsViewed} products)`],
        ["Add-to-cart", summary.addToCart.toLocaleString()],
        ["Checkout started", summary.checkoutStarted.toLocaleString()],
        ["Orders completed", summary.orders.toLocaleString()],
        ["Revenue (tracked orders)", formatCurrency(summary.revenue)],
        ["Conversion rate", percent(summary.conversionRate)]
      ].map(([label, value]) => <article className="portal-card" key={label}><p>{label}</p><strong>{value}</strong></article>)}
    </div>
    <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", margin: "12px 0" }}>
      <BarChart title="Unique visitors" points={series.map((point) => ({ label: point.label, value: point.visitors }))} />
      <BarChart title="Page views" points={series.map((point) => ({ label: point.label, value: point.pageViews }))} />
      <BarChart title="Add-to-cart" points={series.map((point) => ({ label: point.label, value: point.addToCart }))} />
      <BarChart title="Orders completed" points={series.map((point) => ({ label: point.label, value: point.orders }))} />
    </div>
    <section className="portal-card" style={{ overflowX: "auto" }}>
      <h2>Conversion funnel</h2>
      <table style={{ width: "100%", fontSize: 13 }}><tbody>
        {[["Unique visitors", summary.visitors], ["Viewed a product", summary.productViews], ["Added to cart", summary.addToCart], ["Started checkout", summary.checkoutStarted], ["Completed order", summary.orders]].map(([label, value]) =>
          <tr key={String(label)}><td>{label}</td><td style={{ width: "60%" }}><div style={{ background: "#2a78d6", height: 10, borderRadius: 4, width: `${summary.visitors ? Math.min(100, (Number(value) / summary.visitors) * 100) : 0}%`, minWidth: Number(value) ? 2 : 0 }} /></td><td style={{ textAlign: "right" }}>{Number(value).toLocaleString()}</td></tr>)}
      </tbody></table>
    </section>
    <section className="portal-card" style={{ overflowX: "auto", marginTop: 12 }}>
      <h2>Traffic sources</h2>
      <table style={{ width: "100%", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}><th>Source</th><th>Clicks (visits)</th><th>Visitors</th><th>Orders</th><th>Revenue</th></tr></thead>
        <tbody>{sources.map((row) => <tr key={row.source}><td>{row.label}</td><td>{row.clicks}</td><td>{row.visitors}</td><td>{row.orders}</td><td>{formatCurrency(row.revenue)}</td></tr>)}
          {!sources.length && <tr><td colSpan={5}>No visits recorded in this period yet.</td></tr>}</tbody>
      </table>
      <p><Link href={`/admin/marketing/traffic?range=${range}`}>Social media &amp; campaign detail →</Link></p>
    </section>
    <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", margin: "12px 0" }}>
      <section className="portal-card" style={{ overflowX: "auto" }}>
        <h2>Top products</h2>
        <table style={{ width: "100%", fontSize: 13 }}><thead><tr style={{ textAlign: "left" }}><th>Product</th><th>Views</th><th>Add-to-cart</th></tr></thead>
          <tbody>{top.products.map((row) => <tr key={row.productId}><td>{row.name}</td><td>{row.views}</td><td>{row.carts}</td></tr>)}
            {!top.products.length && <tr><td colSpan={3}>No product views yet.</td></tr>}</tbody></table>
      </section>
      <section className="portal-card" style={{ overflowX: "auto" }}>
        <h2>Top vendors</h2>
        <table style={{ width: "100%", fontSize: 13 }}><thead><tr style={{ textAlign: "left" }}><th>Vendor</th><th>Product views</th><th>Paid orders</th><th>Sales</th></tr></thead>
          <tbody>{top.vendors.map((row) => <tr key={row.vendorId}><td>{row.name}</td><td>{row.views}</td><td>{row.orders}</td><td>{formatCurrency(row.revenue)}</td></tr>)}
            {!top.vendors.length && <tr><td colSpan={4}>No vendor activity yet.</td></tr>}</tbody></table>
      </section>
    </div>
    <h2>Marketplace totals</h2>
    <div className="portal-grid">
      {[["Accounts", users], ["Vendors", vendors], ["Products", products], ["Orders", orders]].map(([label, count]) =>
        <article className="portal-card" key={label}><p>{label}</p><strong>{count}</strong></article>)}
      <article className="portal-card"><p>Paid order volume</p><strong>{formatCurrency(Number(paidOrders._sum.total ?? 0))}</strong></article>
      <article className="portal-card"><p>Marketplace commission after reversals</p><strong>{formatCurrency(Number(paidFees._sum.marketplaceFee ?? 0) + Number(commissionReversals._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>Refunded</p><strong>{formatCurrency(Math.abs(Number(refunds._sum.amount ?? 0)))}</strong></article>
      <article className="portal-card"><p>Vendor earnings after adjustments</p><strong>{formatCurrency(Number(vendorEarnings._sum.amount ?? 0) + Number(vendorRefunds._sum.amount ?? 0) + Number(vendorReplacementCosts._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>Net vendor payouts</p><strong>{formatCurrency(Math.abs(Number(payouts._sum.amount ?? 0)))}</strong></article>
    </div>
  </main>;
}
