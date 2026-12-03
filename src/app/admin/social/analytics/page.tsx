import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { RefreshInsightsButton, SpendEditor } from "@/components/SocialAnalyticsActions";
import { insightsMetaScopes } from "@/lib/meta-config";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { socialPerformanceReport, type ReportTotals, type SocialPlatformName, type SocialSegment } from "@/lib/social-report";
import { formatCurrency } from "@/lib/currency";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { getT } from "@/lib/i18n/server";
import type { Translate } from "@/lib/i18n/translate";

export const dynamic = "force-dynamic";

const usd = (t: Translate, value: number) => t.money(value);
const pct = (value: number | null) => (value === null ? "-" : `${(value * 100).toFixed(1)}%`);
const platformLabel = { FACEBOOK_PAGE: "Facebook", INSTAGRAM: "Instagram", X: "X" } as const;
const segmentLabel = { HOUSE: "House links", AFFILIATE: "Affiliate-linked" } as const;
const dateInput = (date: Date) => date.toISOString().slice(0, 10);

function parseDay(value: string | undefined, fallback: Date, endOfDay = false) {
  const parsed = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return fallback;
  return endOfDay ? new Date(parsed.getTime() + 86400000) : parsed;
}

async function TotalsHeader() {
  const t = await getT();
  return <tr><th>{t("Posts")}</th><th>{t("Impressions")}</th><th>{t("Reach")}</th><th>{t("Engagement")}</th><th>{t("Clicks")}</th><th>{t("Orders")}</th><th>{t("Conv.")}</th><th>{t("Gross")}</th><th>{t("Refunds")}</th><th>{t("Net revenue")}</th><th>{t("Marketplace commission")}</th><th>{t("Affiliate commission")}</th></tr>;
}
async function TotalsCells({ totals }: { totals: ReportTotals }) {
  const t = await getT();
  return <>
    <td>{t.num(totals.posts)}</td><td>{t.num(totals.impressions)}</td><td>{t.num(totals.reach)}</td><td>{t.num(totals.engagements)}</td><td>{t.num(totals.clicks)}</td><td>{t.num(totals.conversions)}</td><td>{t.digits(pct(totals.conversionRate))}</td>
    <td>{usd(t, totals.grossRevenue)}</td><td>{usd(t, totals.refunds)}</td><td><strong>{usd(t, totals.netRevenue)}</strong></td><td>{usd(t, totals.marketplaceCommission)}</td><td>{usd(t, totals.affiliateCommission)}</td>
  </>;
}

export default async function SocialAnalyticsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; platform?: string; segment?: string; campaignId?: string }> }) {
  const t = await getT();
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
    <h1>{t("Social analytics")}</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/social">{t("Social media")}</Link> · <Link href="/admin/social/queue">{t("Approval queue")}</Link></p>
    {missingInsights.length > 0 && <p className="notice">{t("Meta insights need these permissions:")}{" "}{missingInsights.join(", ")}{t(". Reconnect Meta and grant them. Clicks, orders and revenue below still work without them.")}</p>}
    <section className="form-card">
      <form method="get" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
        <label>{t("From")}{" "}<input type="date" name="from" defaultValue={dateInput(from)} /></label>
        <label>{t("To")}{" "}<input type="date" name="to" defaultValue={dateInput(new Date(to.getTime() - 86400000))} /></label>
        <label>{t("Platform")}{" "}<select name="platform" defaultValue={platform ?? ""}><option value="">{t("All")}</option><option value="FACEBOOK_PAGE">{t("Facebook")}</option><option value="INSTAGRAM">{t("Instagram")}</option></select></label>
        <label>{t("Links")}{" "}<select name="segment" defaultValue={segment ?? ""}><option value="">{t("All")}</option><option value="HOUSE">{t("House")}</option><option value="AFFILIATE">{t("Affiliate-linked")}</option></select></label>
        <label>{t("Campaign")}{" "}<select name="campaignId" defaultValue={query.campaignId ?? ""}><option value="">{t("All")}</option>{campaignOptions.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label>
        <button className="button" type="submit">{t("Apply")}</button>
      </form>
      <p>{t("Insights last updated:")}{" "}{lastMetric ? t.date(lastMetric.capturedAt, { timeZone: MARKET_TIMEZONE }) : t("never")} · <RefreshInsightsButton /></p>
    </section>
    {!report && <p role="alert" className="notice">{t("Choose a valid date range of up to one year.")}</p>}
    {report && <>
      <section className="form-card">
        <h2>{t("Summary")}</h2>
        <table><thead><TotalsHeader /></thead><tbody><tr><TotalsCells totals={report.totals} /></tr></tbody></table>
        <p>{t("Net revenue = item revenue minus succeeded refunds. Marketplace commission is reduced in proportion to refunds. Click-through rate")}{" "}{pct(report.totals.clickThroughRate)}{" "}{t("· Refund rate")}{" "}{pct(report.totals.refundRate)}{" "}{t("· Net revenue per click")}{" "}{report.totals.netRevenuePerClick === null ? "-" : usd(t, report.totals.netRevenuePerClick)}</p>
        <p>{t("ROI: spend")}{" "}{usd(t, report.totals.spend)}{" "}{t("· net contribution")}{" "}{usd(t, report.totals.netContribution)}{" "}{t("· ROI")}{" "}{report.totals.roi === null ? t("set campaign spend to see ROI") : pct(report.totals.roi)}</p>
        <p>{t("Orders also attributed to an affiliate:")}{" "}{t.num(report.totals.affiliateAttributedConversions)} ({usd(t, report.totals.affiliateAttributedNetRevenue)}{" "}{t("net).")}</p>
      </section>
      <section className="form-card">
        <h2>{t("By platform and link type")}</h2>
        <table>
          <thead><tr><th>{t("Platform")}</th><th>{t("Links")}</th><TotalsHeader /></tr></thead>
          <tbody>{report.byPlatformSegment.map((row) => <tr key={`${row.platform}-${row.segment}`}><td>{t(platformLabel[row.platform])}</td><td>{t(segmentLabel[row.segment])}</td><TotalsCells totals={row} /></tr>)}</tbody>
        </table>
      </section>
      <section className="form-card">
        <h2>{t("Campaigns and ROI")}</h2>
        {report.campaigns.length === 0 ? <p>{t("No campaign activity in this period.")}</p> : <table>
          <thead><tr><th>{t("Campaign")}</th><th>{t("Links")}</th><th>{t("Clicks")}</th><th>{t("Orders")}</th><th>{t("Net revenue")}</th><th>{t("Marketplace commission")}</th><th>{t("Spend")}</th><th>{t("Net contribution")}</th><th>{t("ROI")}</th></tr></thead>
          <tbody>{report.campaigns.map((campaign) => <tr key={campaign.campaignId}>
            <td>{campaign.name}</td><td>{campaign.affiliateLinked ? t("Affiliate") : t("House")}</td><td>{t.num(campaign.clicks)}</td><td>{t.num(campaign.conversions)}</td><td>{usd(t, campaign.netRevenue)}</td><td>{usd(t, campaign.marketplaceCommission)}</td>
            <td><SpendEditor campaignId={campaign.campaignId} spend={campaign.spend} /></td><td>{usd(t, campaign.netContribution)}</td><td>{campaign.roi === null ? "-" : pct(campaign.roi)}</td>
          </tr>)}</tbody>
        </table>}
        <p>{report.notes.spendBasis}</p>
      </section>
      <section className="form-card">
        <h2>{t("Posts")}</h2>
        {report.posts.length === 0 ? <p>{t("No posts with activity in this period.")}</p> : <table>
          <thead><tr><th>{t("Post")}</th><th>{t("Platform")}</th><th>{t("Links")}</th><th>{t("Impr.")}</th><th>{t("Reach")}</th><th>{t("Engage.")}</th><th>{t("Clicks")}</th><th>{t("Orders")}</th><th>{t("Net revenue")}</th></tr></thead>
          <tbody>{report.posts.map((post) => <tr key={post.postId}>
            <td>{post.permalink ? <a href={post.permalink} target="_blank" rel="noreferrer">{post.productName ?? post.campaignName ?? t("Post")}</a> : post.productName ?? post.campaignName ?? t("Post")}</td>
            <td>{t(platformLabel[post.platform])}</td><td>{t(segmentLabel[post.segment])}</td>
            <td>{post.hasInsights ? post.impressions : "-"}</td><td>{post.hasInsights ? post.reach : "-"}</td><td>{post.hasInsights ? post.engagements : "-"}</td>
            <td>{t.num(post.clicks)}</td><td>{t.num(post.conversions)}</td><td>{usd(t, post.netRevenue)}</td>
          </tr>)}</tbody>
        </table>}
        <p>{report.notes.refunds}</p>
      </section>
    </>}
  </main>;
}
