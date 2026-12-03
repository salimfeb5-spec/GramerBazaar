import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { MarketingNav } from "@/components/MarketingNav";
import { requireAdmin } from "@/lib/portal-access";
import { formatCurrency } from "@/lib/currency";
import { analyticsSummary, parseRange, rangeStart, RANGES, recentConversions } from "@/lib/analytics-report";

export const dynamic = "force-dynamic";

/** Marketing → Conversion Tracking: orders with the visit / source that produced them. */
export default async function ConversionsPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  await requireAdmin();
  const range = parseRange((await searchParams).range);
  const start = rangeStart(range);
  const [summary, conversions] = await Promise.all([analyticsSummary(start), recentConversions(start)]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketing</span>
    <h1>Conversion tracking</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/conversions" />
    <nav aria-label="Date range" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
      {Object.entries(RANGES).map(([key, label]) => <Link key={key} href={`/admin/marketing/conversions?range=${key}`} className={key === range ? "button-primary" : "button-outline"}>{label}</Link>)}
    </nav>
    <div className="portal-grid">
      <article className="portal-card"><p>Orders completed</p><strong>{summary.orders}</strong></article>
      <article className="portal-card"><p>Revenue</p><strong>{formatCurrency(summary.revenue)}</strong></article>
      <article className="portal-card"><p>Conversion rate (orders ÷ unique visitors)</p><strong>{(summary.conversionRate * 100).toFixed(1)}%</strong></article>
      <article className="portal-card"><p>Cart → order</p><strong>{summary.addToCart ? ((summary.orders / summary.addToCart) * 100).toFixed(1) : "0.0"}%</strong></article>
    </div>
    <section className="portal-card" style={{ overflowX: "auto", marginTop: 12 }}>
      <h2>Recent conversions</h2>
      <table style={{ width: "100%", fontSize: 13 }}><thead><tr style={{ textAlign: "left" }}><th>Date (UTC)</th><th>Order</th><th>Value</th><th>Source</th><th>Landing page</th><th>Visitor ID</th></tr></thead>
        <tbody>{conversions.map((row) => <tr key={row.orderId}><td>{row.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td><td><Link href={`/admin/orders?q=${encodeURIComponent(row.orderNumber)}`}>{row.orderNumber}</Link></td><td>{formatCurrency(row.value)}</td><td>{row.sourceLabel}</td><td>{row.landingPage ?? "—"}</td><td><small>{row.visitorId.slice(0, 8)}</small></td></tr>)}
          {!conversions.length && <tr><td colSpan={6}>No conversions recorded in this period yet.</td></tr>}</tbody></table>
    </section>
  </main>;
}
