import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { MarketingNav } from "@/components/MarketingNav";
import { BarChart } from "@/components/BarChart";
import { requireAdmin } from "@/lib/portal-access";
import { formatCurrency } from "@/lib/currency";
import { campaignsAndLandingPages, parseRange, rangeStart, RANGES, trafficSources } from "@/lib/analytics-report";
import { getSiteUrl } from "@/lib/site-url";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const SOCIAL = ["FACEBOOK", "INSTAGRAM", "TIKTOK", "YOUTUBE", "X", "WHATSAPP", "MESSENGER", "GOOGLE", "DIRECT"];

/** Marketing → Social Media Traffic: clicks, visitors, orders, revenue per source + campaign links. */
export default async function TrafficPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const range = parseRange((await searchParams).range);
  const start = rangeStart(range);
  const [sources, detail] = await Promise.all([trafficSources(start), campaignsAndLandingPages(start)]);
  const bySource = new Map(sources.map((row) => [row.source, row]));
  const cards = [...SOCIAL.map((source) => bySource.get(source) ?? { source, label: source, clicks: 0, visitors: 0, orders: 0, revenue: 0 }), ...sources.filter((row) => !SOCIAL.includes(row.source))];
  const site = getSiteUrl() ?? "https://gramerbazaar.com";
  const example = new URL("/products/your-product", site);
  example.searchParams.set("utm_source", "facebook");
  example.searchParams.set("utm_campaign", "black-friday");
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Social media traffic")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/traffic" />
    <nav aria-label={t("Date range")} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
      {Object.entries(RANGES).map(([key, label]) => <Link key={key} href={`/admin/marketing/traffic?range=${key}`} className={key === range ? "button-primary" : "button-outline"}>{t(label)}</Link>)}
    </nav>
    <p>{t("Each arrival from a link is a click. Sources are detected from the referring site (facebook.com, instagram.com, t.co, google.com …), click ids (fbclid, gclid, ttclid) and campaign tags. WhatsApp and Messenger often hide the referrer: tag those links with")}{" "}<code>?utm_source=whatsapp</code>{" "}{t("or")}{" "}<code>?utm_source=messenger</code>.</p>
    <div className="portal-grid">
      {cards.map((row) => <article className="portal-card" key={row.source}>
        <h2 style={{ fontSize: 16 }}>{"label" in row && row.label !== row.source ? row.label : row.source}</h2>
        <p>{t("Clicks")}{" "}<strong>{t.num(row.clicks)}</strong>{" "}{t("· Visitors")}{" "}<strong>{t.num(row.visitors)}</strong></p>
        <p>{t("Orders")}{" "}<strong>{t.num(row.orders)}</strong>{" "}{t("· Revenue")}{" "}<strong>{t.money(row.revenue)}</strong></p>
      </article>)}
    </div>
    <BarChart title={t("Clicks by source")} points={sources.map((row) => ({ label: row.label, value: row.clicks }))} />
    <section className="portal-card" style={{ overflowX: "auto", marginTop: 12 }}>
      <h2>{t("Campaigns (utm_campaign)")}</h2>
      <table style={{ width: "100%", fontSize: 13 }}><thead><tr style={{ textAlign: "left" }}><th>{t("Source")}</th><th>{t("Campaign")}</th><th>{t("Clicks")}</th><th>{t("Orders")}</th><th>{t("Revenue")}</th></tr></thead>
        <tbody>{detail.campaigns.map((row) => <tr key={`${row.source}-${row.campaign}`}><td>{row.source}</td><td>{row.campaign}</td><td>{t.num(row.visits)}</td><td>{t.num(row.orders)}</td><td>{t.money(row.revenue)}</td></tr>)}
          {!detail.campaigns.length && <tr><td colSpan={5}>{t("No tagged campaign links yet.")}</td></tr>}</tbody></table>
      <p>{t("Tag links you post:")}{" "}<code style={{ wordBreak: "break-all" }}>{example.toString()}</code></p>
    </section>
    <section className="portal-card" style={{ overflowX: "auto", marginTop: 12 }}>
      <h2>{t("Landing pages (non-direct traffic)")}</h2>
      <table style={{ width: "100%", fontSize: 13 }}><thead><tr style={{ textAlign: "left" }}><th>{t("Landing page")}</th><th>{t("Visits")}</th><th>{t("Orders")}</th></tr></thead>
        <tbody>{detail.landingPages.map((row) => <tr key={row.landingPage}><td>{row.landingPage}</td><td>{t.num(row.visits)}</td><td>{t.num(row.orders)}</td></tr>)}
          {!detail.landingPages.length && <tr><td colSpan={3}>{t("No referred visits yet.")}</td></tr>}</tbody></table>
    </section>
  </main>;
}
