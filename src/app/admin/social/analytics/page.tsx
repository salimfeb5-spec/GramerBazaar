import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { RefreshInsightsButton, SpendEditor } from "@/components/SocialAnalyticsActions";
import { insightsMetaScopes } from "@/lib/meta-config";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { socialPerformanceReport, type ReportTotals, type SocialPlatformName, type SocialSegment } from "@/lib/social-report";
import { formatCurrency } from "@/lib/currency";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";

export const dynamic = "force-dynamic";

const usd = (value: number) => formatCurrency(value);
const pct = (value: number | null) => (value === null ? "-" : `${(value * 100).toFixed(1)}%`);
const platformLabel = { FACEBOOK_PAGE: "Facebook", INSTAGRAM: "Instagram", X: "X" } as const;
const segmentLabel = { HOUSE: "House links", AFFILIATE: "Affiliate-linked" } as const;
const dateInput = (date: Date) => date.toISOString().slice(0, 10);

function parseDay(value: string | undefined, fallback: Date, endOfDay = false) {
  const parsed = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return fallback;
  return endOfDay ? new Date(parsed.getTime() + 86400000) : parsed;
}

function TotalsHeader() {
  return <tr><th>Posts</th><th>Impressions</th><th>Reach</th><th>Engagement</th><th>Clicks</th><th>Orders</th><th>Conv.</th><th>Gross</th><th>Refunds</th><th>Net revenue</th><th>Marketplace commission</th><th>Affiliate commission</th></tr>;
}
function TotalsCells({ totals }: { totals: ReportTotals }) {
  return <>
    <td>{totals.posts}</td><td>{totals.impressions}</td><td>{totals.reach}</td><td>{totals.engagements}</td><td>{totals.clicks}</td><td>{totals.conversions}</td><td>{pct(totals.conversionRate)}</td>
    <td>{usd(totals.grossRevenue)}</td><td>{usd(totals.refunds)}</td><td><strong>{usd(totals.netRevenue)}</strong></td><td>{usd(totals.marketplaceCommission)}</td><td>{usd(totals.affiliateCommission)}</td>
  </>;
}

export default async function SocialAnalyticsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; platform?: string; segment?: string; campaignId?: string }> }) {
  await requireAdmin();
  const query = await searchParams;
  const today = new Date();
  const from = parseDay(query.from, new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 29)));
  const to = parseDay(query.to, new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1)), Boolean(query.to));
  const rangeOk = from < to && to.getTime() - from.getTime() <= 366 * 86400000;
  const platform = query.platform === "FACEBOOK_PAGE" || query.platform === "INSTAGRAM" ? query.platform as SocialPlatformName : undefined;
  const segment = query.segment === "HOUSE" || query.segment === "AFFILIATE" ? query.segment as SocialSegment : undefined;

  const [report, campaignOptions, connection, lastMetric] = await Promise.all([
    rangeOk ? socialPerformanceReport(prisma, { from, to }, { platform, segment, campaignId: query.campaignId || undefined }) : null,
    prisma.socialCampaign.findMany({ orderBy: { createdAt: "desc" }, take: 100, select: { id: true, name: true } }),
    prisma.socialConnection.findFirst({ where: { provider: "META" }, orderBy: { createdAt: "desc" }, select: { scopes: true } }),
    prisma.socialPostMetric.findFirst({ orderBy: { capturedAt: "desc" }, select: { capturedAt: true } })
  ]);
  const missingInsights = Object.values(insightsMetaScopes).filter((scope) => !connection?.scopes.includes(scope));

  return <main className="subpage">
    <h1>Social analytics</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/social">Social media</Link> · <Link href="/admin/social/queue">Approval queue</Link></p>
    {missingInsights.length > 0 && <p className="notice">Meta insights need these permissions: {missingInsights.join(", ")}. Reconnect Meta and grant them. Clicks, orders and revenue below still work without them.</p>}
    <section className="form-card">
      <form method="get" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
        <label>From <input type="date" name="from" defaultValue={dateInput(from)} /></label>
        <label>To <input type="date" name="to" defaultValue={dateInput(new Date(to.getTime() - 86400000))} /></label>
        <label>Platform <select name="platform" defaultValue={platform ?? ""}><option value="">All</option><option value="FACEBOOK_PAGE">Facebook</option><option value="INSTAGRAM">Instagram</option></select></label>
        <label>Links <select name="segment" defaultValue={segment ?? ""}><option value="">All</option><option value="HOUSE">House</option><option value="AFFILIATE">Affiliate-linked</option></select></label>
        <label>Campaign <select name="campaignId" defaultValue={query.campaignId ?? ""}><option value="">All</option>{campaignOptions.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label>
        <button className="button" type="submit">Apply</button>
      </form>
      <p>Insights last updated: {lastMetric ? lastMetric.capturedAt.toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE }) : "never"} · <RefreshInsightsButton /></p>
    </section>
    {!report && <p role="alert" className="notice">Choose a valid date range of up to one year.</p>}
    {report && <>
      <section className="form-card">
        <h2>Summary</h2>
        <table><thead><TotalsHeader /></thead><tbody><tr><TotalsCells totals={report.totals} /></tr></tbody></table>
        <p>Net revenue = item revenue minus succeeded refunds. Marketplace commission is reduced in proportion to refunds. Click-through rate {pct(report.totals.clickThroughRate)} · Refund rate {pct(report.totals.refundRate)} · Net revenue per click {report.totals.netRevenuePerClick === null ? "-" : usd(report.totals.netRevenuePerClick)}</p>
        <p>ROI: spend {usd(report.totals.spend)} · net contribution {usd(report.totals.netContribution)} · ROI {report.totals.roi === null ? "set campaign spend to see ROI" : pct(report.totals.roi)}</p>
        <p>Orders also attributed to an affiliate: {report.totals.affiliateAttributedConversions} ({usd(report.totals.affiliateAttributedNetRevenue)} net).</p>
      </section>
      <section className="form-card">
        <h2>By platform and link type</h2>
        <table>
          <thead><tr><th>Platform</th><th>Links</th><TotalsHeader /></tr></thead>
          <tbody>{report.byPlatformSegment.map((row) => <tr key={`${row.platform}-${row.segment}`}><td>{platformLabel[row.platform]}</td><td>{segmentLabel[row.segment]}</td><TotalsCells totals={row} /></tr>)}</tbody>
        </table>
      </section>
      <section className="form-card">
        <h2>Campaigns and ROI</h2>
        {report.campaigns.length === 0 ? <p>No campaign activity in this period.</p> : <table>
          <thead><tr><th>Campaign</th><th>Links</th><th>Clicks</th><th>Orders</th><th>Net revenue</th><th>Marketplace commission</th><th>Spend</th><th>Net contribution</th><th>ROI</th></tr></thead>
          <tbody>{report.campaigns.map((campaign) => <tr key={campaign.campaignId}>
            <td>{campaign.name}</td><td>{campaign.affiliateLinked ? "Affiliate" : "House"}</td><td>{campaign.clicks}</td><td>{campaign.conversions}</td><td>{usd(campaign.netRevenue)}</td><td>{usd(campaign.marketplaceCommission)}</td>
            <td><SpendEditor campaignId={campaign.campaignId} spend={campaign.spend} /></td><td>{usd(campaign.netContribution)}</td><td>{campaign.roi === null ? "-" : pct(campaign.roi)}</td>
          </tr>)}</tbody>
        </table>}
        <p>{report.notes.spendBasis}</p>
      </section>
      <section className="form-card">
        <h2>Posts</h2>
        {report.posts.length === 0 ? <p>No posts with activity in this period.</p> : <table>
          <thead><tr><th>Post</th><th>Platform</th><th>Links</th><th>Impr.</th><th>Reach</th><th>Engage.</th><th>Clicks</th><th>Orders</th><th>Net revenue</th></tr></thead>
          <tbody>{report.posts.map((post) => <tr key={post.postId}>
            <td>{post.permalink ? <a href={post.permalink} target="_blank" rel="noreferrer">{post.productName ?? post.campaignName ?? "Post"}</a> : post.productName ?? post.campaignName ?? "Post"}</td>
            <td>{platformLabel[post.platform]}</td><td>{segmentLabel[post.segment]}</td>
            <td>{post.hasInsights ? post.impressions : "-"}</td><td>{post.hasInsights ? post.reach : "-"}</td><td>{post.hasInsights ? post.engagements : "-"}</td>
            <td>{post.clicks}</td><td>{post.conversions}</td><td>{usd(post.netRevenue)}</td>
          </tr>)}</tbody>
        </table>}
        <p>{report.notes.refunds}</p>
      </section>
    </>}
  </main>;
}
