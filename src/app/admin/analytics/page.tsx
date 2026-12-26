import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import Link from "next/link";
import { BarChart } from "@/components/BarChart";
import { analyticsSeries, analyticsSummary, parseRange, rangeStart, RANGES, topProductsAndVendors, trafficSources } from "@/lib/analytics-report";
import { getT } from "@/lib/i18n/server";
import { supplierGrossDifference } from "@/lib/supplier-payout";

export const dynamic = "force-dynamic";

export default async function AdminAnalyticsPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const t = await getT();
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
  const [users, vendors, products, orders, paidOrders, paidFees, commissionReversals, refunds, vendorEarnings, vendorRefunds, vendorReplacementCosts, payouts, supplierLines] = await Promise.all([
    prisma.user.count(),
    prisma.vendor.count(),
    prisma.product.count(),
    prisma.order.count(),
    prisma.order.aggregate({ where: { paymentStatus: "PAID" }, _sum: { total: true } }),
    // Commission from vendor sales only: on supplier lines the marketplace keeps the whole line and pays the supplier.
    prisma.orderItem.aggregate({ where: { order: { paymentStatus: "PAID" }, supplierSource: null }, _sum: { marketplaceFee: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "MARKETPLACE", type: "COMMISSION_REVERSAL" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "MARKETPLACE", type: { in: ["REFUND", "PARTIAL_REFUND"] } }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "VENDOR", type: "SALE" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "VENDOR", type: "REFUND" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "VENDOR", type: "REPLACEMENT" }, _sum: { amount: true } }),
    prisma.financialLedgerEntry.aggregate({ where: { accountType: "MARKETPLACE", type: "PAYOUT" }, _sum: { amount: true } }),
    // Supplier products (Dropshipping.com.bd, DropBazar BD, ResellAPI) on paid orders, from the cost snapshot taken at checkout.
    prisma.orderItem.findMany({ where: { order: { paymentStatus: "PAID" }, supplierSource: { not: null } }, select: { unitPrice: true, quantity: true, supplierUnitCost: true } })
  ]);
  const supplier = supplierGrossDifference(supplierLines);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Marketplace analytics")}</h1>
    <PortalNavigation type="admin" />
    <nav aria-label={t("Date range")} style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
      {Object.entries(RANGES).map(([key, label]) => <Link key={key} href={`/admin/analytics?range=${key}`} className={key === range ? "button-primary" : "button-outline"} aria-current={key === range ? "page" : undefined}>{t(label)}</Link>)}
      <Link className="button-link" href="/admin/marketing">{t("Marketing dashboard →")}</Link>
    </nav>
    <h2>{t("Website analytics (")}{RANGES[range]})</h2>
    <p>{t("First-party data stored by GramerBazaar (no Google Analytics / Facebook Pixel). Visitors who chose “Necessary only” or send Global Privacy Control are not counted. Times are UTC.")}</p>
    <div className="portal-grid">
      {[
        ["Total visitors (visits)", t.num(summary.visits)],
        ["Unique visitors", t.num(summary.visitors)],
        ["Returning visitors", t.num(summary.returningVisitors)],
        ["Page views", t.num(summary.pageViews)],
        ["Product views", `${t.num(summary.productViews)} (${summary.productsViewed} products)`],
        ["Add-to-cart", t.num(summary.addToCart)],
        ["Checkout started", t.num(summary.checkoutStarted)],
        ["Orders completed", t.num(summary.orders)],
        ["Revenue (tracked orders)", t.money(summary.revenue)],
        ["Conversion rate", percent(summary.conversionRate)]
      ].map(([label, value]) => <article className="portal-card" key={label}><p>{t(label)}</p><strong>{value}</strong></article>)}
    </div>
    <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", margin: "12px 0" }}>
      <BarChart title={t("Unique visitors")} points={series.map((point) => ({ label: point.label, value: point.visitors }))} />
      <BarChart title={t("Page views")} points={series.map((point) => ({ label: point.label, value: point.pageViews }))} />
      <BarChart title={t("Add-to-cart")} points={series.map((point) => ({ label: point.label, value: point.addToCart }))} />
      <BarChart title={t("Orders completed")} points={series.map((point) => ({ label: point.label, value: point.orders }))} />
    </div>
    <section className="portal-card" style={{ overflowX: "auto" }}>
      <h2>{t("Conversion funnel")}</h2>
      <table style={{ width: "100%", fontSize: 13 }}><tbody>
        {[["Unique visitors", summary.visitors], ["Viewed a product", summary.productViews], ["Added to cart", summary.addToCart], ["Started checkout", summary.checkoutStarted], ["Completed order", summary.orders]].map(([label, value]) =>
          <tr key={String(label)}><td>{label}</td><td style={{ width: "60%" }}><div style={{ background: "#2a78d6", height: 10, borderRadius: 4, width: `${summary.visitors ? Math.min(100, (Number(value) / summary.visitors) * 100) : 0}%`, minWidth: Number(value) ? 2 : 0 }} /></td><td style={{ textAlign: "right" }}>{t.num(Number(value))}</td></tr>)}
      </tbody></table>
    </section>
    <section className="portal-card" style={{ overflowX: "auto", marginTop: 12 }}>
      <h2>{t("Traffic sources")}</h2>
      <table style={{ width: "100%", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}><th>{t("Source")}</th><th>{t("Clicks (visits)")}</th><th>{t("Visitors")}</th><th>{t("Orders")}</th><th>{t("Revenue")}</th></tr></thead>
        <tbody>{sources.map((row) => <tr key={row.source}><td>{row.label}</td><td>{t.num(row.clicks)}</td><td>{t.num(row.visitors)}</td><td>{t.num(row.orders)}</td><td>{t.money(row.revenue)}</td></tr>)}
          {!sources.length && <tr><td colSpan={5}>{t("No visits recorded in this period yet.")}</td></tr>}</tbody>
      </table>
      <p><Link href={`/admin/marketing/traffic?range=${range}`}>{t("Social media & campaign detail →")}</Link></p>
    </section>
    <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", margin: "12px 0" }}>
      <section className="portal-card" style={{ overflowX: "auto" }}>
        <h2>{t("Top products")}</h2>
        <table style={{ width: "100%", fontSize: 13 }}><thead><tr style={{ textAlign: "left" }}><th>{t("Product")}</th><th>{t("Views")}</th><th>{t("Add-to-cart")}</th></tr></thead>
          <tbody>{top.products.map((row) => <tr key={row.productId}><td>{row.name}</td><td>{t.num(row.views)}</td><td>{t.num(row.carts)}</td></tr>)}
            {!top.products.length && <tr><td colSpan={3}>{t("No product views yet.")}</td></tr>}</tbody></table>
      </section>
      <section className="portal-card" style={{ overflowX: "auto" }}>
        <h2>{t("Top vendors")}</h2>
        <table style={{ width: "100%", fontSize: 13 }}><thead><tr style={{ textAlign: "left" }}><th>{t("Vendor")}</th><th>{t("Product views")}</th><th>{t("Paid orders")}</th><th>{t("Sales")}</th></tr></thead>
          <tbody>{top.vendors.map((row) => <tr key={row.vendorId}><td>{row.name}</td><td>{t.num(row.views)}</td><td>{t.num(row.orders)}</td><td>{t.money(row.revenue)}</td></tr>)}
            {!top.vendors.length && <tr><td colSpan={4}>{t("No vendor activity yet.")}</td></tr>}</tbody></table>
      </section>
    </div>
    <h2>{t("Marketplace totals")}</h2>
    <div className="portal-grid">
      {[["Accounts", users], ["Vendors", vendors], ["Products", products], ["Orders", orders]].map(([label, count]) =>
        <article className="portal-card" key={label}><p>{label}</p><strong>{count}</strong></article>)}
      <article className="portal-card"><p>{t("Paid order volume")}</p><strong>{t.money(Number(paidOrders._sum.total ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Marketplace commission after reversals")}</p><strong>{t.money(Number(paidFees._sum.marketplaceFee ?? 0) + Number(commissionReversals._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Refunded")}</p><strong>{t.money(Math.abs(Number(refunds._sum.amount ?? 0)))}</strong></article>
      <article className="portal-card"><p>{t("Vendor earnings after adjustments")}</p><strong>{t.money(Number(vendorEarnings._sum.amount ?? 0) + Number(vendorRefunds._sum.amount ?? 0) + Number(vendorReplacementCosts._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Net vendor payouts")}</p><strong>{t.money(Math.abs(Number(payouts._sum.amount ?? 0)))}</strong></article>
      <article className="portal-card"><p>{t("Supplier product sales")}</p><strong>{t.money(supplier.sales)}</strong><small>{t("Supplier cost")} {t.money(supplier.supplierCost)}</small></article>
      <article className="portal-card"><p>{t("Supplier gross difference")}</p><strong>{t.money(supplier.grossDifference)}</strong><small>{t("Before delivery, payment fees, refunds and returns. Not final profit.")}</small></article>
    </div>
  </main>;
}
