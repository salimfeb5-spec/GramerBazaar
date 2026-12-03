import type { PrismaClient } from "@prisma/client";

export type SocialAnalyticsRow = {
  postId: string; campaignId: string | null; platform: string; productName: string | null;
  clicks: number; botClicks: number; uniqueVisitors: number; conversions: number; revenue: number; conversionRate: number;
};

// Bot clicks are reported separately and excluded from clicks, visitors and conversion rate.
export async function socialClickAnalytics(prisma: PrismaClient, range: { from: Date; to: Date }, campaignId?: string) {
  const postFilter = campaignId ? { campaignId } : {};
  const clicks = await prisma.socialLinkClick.findMany({
    where: { clickedAt: { gte: range.from, lt: range.to }, post: postFilter },
    select: { postId: true, isBot: true, visitorHash: true }
  });
  const conversions = await prisma.socialConversion.findMany({
    where: { createdAt: { gte: range.from, lt: range.to }, post: postFilter },
    select: { postId: true, revenue: true }
  });
  const postIds = [...new Set([...clicks.map((click) => click.postId), ...conversions.map((conversion) => conversion.postId)])];
  const posts = await prisma.socialPost.findMany({
    where: { id: { in: postIds } },
    select: { id: true, campaignId: true, account: { select: { platform: true } }, product: { select: { name: true } } }
  });

  const rows = posts.map((post): SocialAnalyticsRow => {
    const own = clicks.filter((click) => click.postId === post.id);
    const human = own.filter((click) => !click.isBot);
    const sold = conversions.filter((conversion) => conversion.postId === post.id);
    return {
      postId: post.id, campaignId: post.campaignId, platform: post.account.platform, productName: post.product?.name ?? null,
      clicks: human.length, botClicks: own.length - human.length,
      uniqueVisitors: new Set(human.flatMap((click) => click.visitorHash ? [click.visitorHash] : [])).size,
      conversions: sold.length, revenue: Math.round(sold.reduce((sum, conversion) => sum + Number(conversion.revenue), 0) * 100) / 100,
      conversionRate: human.length ? Math.round((sold.length / human.length) * 10000) / 10000 : 0
    };
  }).sort((a, b) => b.clicks - a.clicks);

  const sum = (key: "clicks" | "botClicks" | "conversions" | "revenue") => Math.round(rows.reduce((total, row) => total + row[key], 0) * 100) / 100;
  const byPlatform = Object.fromEntries(["FACEBOOK_PAGE", "INSTAGRAM", "X"].map((platform) => {
    const subset = rows.filter((row) => row.platform === platform);
    return [platform, { clicks: subset.reduce((n, row) => n + row.clicks, 0), conversions: subset.reduce((n, row) => n + row.conversions, 0) }];
  }));
  return { totals: { clicks: sum("clicks"), botClicks: sum("botClicks"), conversions: sum("conversions"), revenue: sum("revenue") }, byPlatform, posts: rows };
}
