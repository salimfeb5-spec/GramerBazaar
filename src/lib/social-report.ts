import type { PrismaClient } from "@prisma/client";

export type SocialPlatformName = "FACEBOOK_PAGE" | "INSTAGRAM" | "X";
export type SocialSegment = "HOUSE" | "AFFILIATE";

const cents = (value: number) => Math.round(value * 100) / 100;
const ratio = (top: number, bottom: number, digits = 4) => (bottom > 0 ? Math.round((top / bottom) * 10 ** digits) / 10 ** digits : null);

export type PostReportRow = {
  postId: string; campaignId: string | null; campaignName: string | null; platform: SocialPlatformName; segment: SocialSegment;
  productName: string | null; publishedAt: string | null; permalink: string | null; hasInsights: boolean;
  impressions: number; reach: number; engagements: number;
  clicks: number; botClicks: number; uniqueVisitors: number; conversions: number;
  grossRevenue: number; refunds: number; netRevenue: number;
  marketplaceCommission: number; affiliateCommission: number;
  affiliateAttributedConversions: number; affiliateAttributedNetRevenue: number;
};

export type ReportTotals = Omit<PostReportRow, "postId" | "campaignId" | "campaignName" | "platform" | "segment" | "productName" | "publishedAt" | "permalink" | "hasInsights"> & {
  posts: number; postsWithInsights: number;
  conversionRate: number | null; clickThroughRate: number | null; refundRate: number | null; netRevenuePerClick: number | null;
};

const sumKeys = [
  "impressions", "reach", "engagements", "clicks", "botClicks", "uniqueVisitors", "conversions", "grossRevenue", "refunds", "netRevenue",
  "marketplaceCommission", "affiliateCommission", "affiliateAttributedConversions", "affiliateAttributedNetRevenue"
] as const;

// Visitors are summed per post, so a visitor who clicked two posts counts twice in a rollup.
export function summarizeRows(rows: PostReportRow[]): ReportTotals {
  const totals = { posts: rows.length, postsWithInsights: rows.filter((row) => row.hasInsights).length } as ReportTotals;
  for (const key of sumKeys) totals[key] = cents(rows.reduce((sum, row) => sum + row[key], 0));
  totals.conversionRate = ratio(totals.conversions, totals.clicks);
  totals.clickThroughRate = ratio(totals.clicks, totals.impressions);
  totals.refundRate = ratio(totals.refunds, totals.grossRevenue);
  totals.netRevenuePerClick = totals.clicks > 0 ? cents(totals.netRevenue / totals.clicks) : null;
  return totals;
}

// Return on spend: what the marketplace kept from net sales (its commission after refunds) against what an admin recorded as campaign spend.
// Affiliate commission is vendor-funded, so it is shown but not counted as a marketplace cost.
export function roiFor(netMarketplaceCommission: number, spend: number) {
  return { spend: cents(spend), netContribution: cents(netMarketplaceCommission - spend), roi: spend > 0 ? Math.round(((netMarketplaceCommission - spend) / spend) * 10000) / 10000 : null };
}

export type ReportFilters = { campaignId?: string; platform?: SocialPlatformName; segment?: SocialSegment };

export async function socialPerformanceReport(prisma: PrismaClient, range: { from: Date; to: Date }, filters: ReportFilters = {}) {
  const postFilter = {
    ...(filters.campaignId ? { campaignId: filters.campaignId } : {}),
    ...(filters.platform ? { account: { platform: filters.platform } } : {}),
    ...(filters.segment === "AFFILIATE" ? { link: { affiliateLinkId: { not: null } } } : filters.segment === "HOUSE" ? { OR: [{ link: null }, { link: { affiliateLinkId: null } }] } : {})
  };
  const clickWhere = { clickedAt: { gte: range.from, lt: range.to }, post: postFilter };

  const [clickGroups, visitors, conversions] = await Promise.all([
    prisma.socialLinkClick.groupBy({ by: ["postId", "isBot"], where: clickWhere, _count: { _all: true } }),
    prisma.socialLinkClick.findMany({ where: { ...clickWhere, isBot: false, visitorHash: { not: null } }, distinct: ["postId", "visitorHash"], select: { postId: true } }),
    prisma.socialConversion.findMany({
      where: { createdAt: { gte: range.from, lt: range.to }, post: postFilter },
      select: {
        postId: true, revenue: true, orderItemId: true,
        orderItem: { select: { marketplaceFee: true, affiliateAttribution: { select: { id: true } }, affiliateEarning: { select: { amount: true, reversedAmount: true } } } }
      }
    })
  ]);

  // Refunds are counted for the converted items whenever they happened, so net revenue reflects returns that arrive after the report period.
  const refundRecords = conversions.length
    ? await prisma.stripeRefundRecord.findMany({ where: { status: "succeeded", case: { orderItemId: { in: conversions.map((item) => item.orderItemId) } } }, select: { amount: true, case: { select: { orderItemId: true } } } })
    : [];
  const refundedByItem = new Map<string, number>();
  for (const record of refundRecords) refundedByItem.set(record.case.orderItemId, (refundedByItem.get(record.case.orderItemId) ?? 0) + Number(record.amount));

  const activeIds = [...new Set([...clickGroups.map((group) => group.postId), ...conversions.map((conversion) => conversion.postId)])];
  const posts = await prisma.socialPost.findMany({
    where: { AND: [postFilter, { OR: [{ id: { in: activeIds } }, { status: "PUBLISHED", publishedAt: { gte: range.from, lt: range.to } }] }] },
    select: {
      id: true, campaignId: true, publishedAt: true, permalink: true,
      campaign: { select: { name: true } }, account: { select: { platform: true } }, product: { select: { name: true } }, link: { select: { affiliateLinkId: true } }
    }
  });
  const ids = posts.map((post) => post.id);
  const metricRows = ids.length ? await prisma.socialPostMetric.findMany({ where: { postId: { in: ids } }, orderBy: { capturedAt: "desc" }, distinct: ["postId"] }) : [];
  const metricByPost = new Map(metricRows.map((metric) => [metric.postId, metric]));

  const rows = posts.map((post): PostReportRow => {
    const groups = clickGroups.filter((group) => group.postId === post.id);
    const human = groups.find((group) => !group.isBot)?._count._all ?? 0;
    const bots = groups.find((group) => group.isBot)?._count._all ?? 0;
    const metric = metricByPost.get(post.id);
    let gross = 0; let refunds = 0; let commission = 0; let affiliate = 0; let attributed = 0; let attributedNet = 0;
    const sold = conversions.filter((conversion) => conversion.postId === post.id);
    for (const conversion of sold) {
      const revenue = Number(conversion.revenue);
      const refunded = Math.min(revenue, refundedByItem.get(conversion.orderItemId) ?? 0);
      const kept = revenue > 0 ? 1 - refunded / revenue : 0;
      gross += revenue; refunds += refunded;
      // Partial refunds reverse the marketplace commission proportionally.
      commission += Number(conversion.orderItem.marketplaceFee) * kept;
      const earning = conversion.orderItem.affiliateEarning;
      if (earning) affiliate += Math.max(0, Number(earning.amount) - Number(earning.reversedAmount));
      if (conversion.orderItem.affiliateAttribution) { attributed += 1; attributedNet += revenue - refunded; }
    }
    return {
      postId: post.id, campaignId: post.campaignId, campaignName: post.campaign?.name ?? null, platform: post.account.platform,
      segment: post.link?.affiliateLinkId ? "AFFILIATE" : "HOUSE", productName: post.product?.name ?? null,
      publishedAt: post.publishedAt?.toISOString() ?? null, permalink: post.permalink, hasInsights: Boolean(metric),
      impressions: metric?.impressions ?? 0, reach: metric?.reach ?? 0,
      engagements: metric ? metric.likes + metric.comments + metric.shares + metric.saves : 0,
      clicks: human, botClicks: bots, uniqueVisitors: visitors.filter((visitor) => visitor.postId === post.id).length, conversions: sold.length,
      grossRevenue: cents(gross), refunds: cents(refunds), netRevenue: cents(gross - refunds),
      marketplaceCommission: cents(commission), affiliateCommission: cents(affiliate),
      affiliateAttributedConversions: attributed, affiliateAttributedNetRevenue: cents(attributedNet)
    };
  });

  const campaignIds = [...new Set(rows.flatMap((row) => row.campaignId ? [row.campaignId] : []))];
  const campaignRecords = campaignIds.length
    ? await prisma.socialCampaign.findMany({ where: { id: { in: campaignIds } }, select: { id: true, name: true, type: true, status: true, spend: true, affiliateLinkId: true } })
    : [];
  const campaigns = campaignRecords.map((campaign) => {
    const totals = summarizeRows(rows.filter((row) => row.campaignId === campaign.id));
    return { campaignId: campaign.id, name: campaign.name, type: campaign.type, status: campaign.status, affiliateLinked: Boolean(campaign.affiliateLinkId), ...totals, ...roiFor(totals.marketplaceCommission, Number(campaign.spend)) };
  }).sort((a, b) => b.netRevenue - a.netRevenue);

  const platforms: SocialPlatformName[] = ["FACEBOOK_PAGE", "INSTAGRAM", "X"];
  const segments: SocialSegment[] = ["HOUSE", "AFFILIATE"];
  const totals = summarizeRows(rows);
  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    totals: { ...totals, ...roiFor(totals.marketplaceCommission, campaigns.reduce((sum, campaign) => sum + campaign.spend, 0)) },
    byPlatform: Object.fromEntries(platforms.map((platform) => [platform, summarizeRows(rows.filter((row) => row.platform === platform))])) as Record<SocialPlatformName, ReportTotals>,
    bySegment: Object.fromEntries(segments.map((segment) => [segment, summarizeRows(rows.filter((row) => row.segment === segment))])) as Record<SocialSegment, ReportTotals>,
    byPlatformSegment: platforms.flatMap((platform) => segments.map((segment) => ({ platform, segment, ...summarizeRows(rows.filter((row) => row.platform === platform && row.segment === segment)) }))),
    campaigns,
    posts: [...rows].sort((a, b) => b.netRevenue - a.netRevenue || b.clicks - a.clicks).slice(0, 100),
    notes: {
      spendBasis: "Campaign spend is the lifetime amount recorded for the campaign, included in full for campaigns with activity in this period.",
      refunds: "Refunds are succeeded item refunds, capped at the item revenue. Delivery-dispute refunds are not itemised and are not deducted."
    }
  };
}
