import Link from "next/link";
import { MarketingNav } from "@/components/MarketingNav";
import { PortalNavigation } from "@/components/PortalNavigation";
import { SubNav } from "@/components/SubNav";
import { formatCurrency } from "@/lib/currency";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { autoPostAnalytics, platformNames } from "@/lib/social-auto-post";
import { autoPostSubNav } from "@/lib/social-auto-post-view";
import { daysAgo } from "@/lib/date-range";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const ranges = { "7": 7, "30": 30, "90": 90 } as const;

/** Admin → Marketing → Social Auto Post → Analytics: posts, clicks and orders per platform. */
export default async function SocialAutoPostAnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const { days: requested } = await searchParams;
  const days = requested && requested in ranges ? ranges[requested as keyof typeof ranges] : 30;
  const from = daysAgo(days);
  const rows = await autoPostAnalytics(prisma, from);
  const all = [...rows.map((row) => ({ ...row, name: platformNames[row.platform], available: true })), { platform: "TIKTOK", name: platformNames.TIKTOK, posts: 0, clicks: 0, orders: 0, revenue: 0, available: false }];
  const max = Math.max(1, ...all.map((row) => row.clicks));
  const totals = rows.reduce((sum, row) => ({ posts: sum.posts + row.posts, clicks: sum.clicks + row.clicks, orders: sum.orders + row.orders, revenue: sum.revenue + row.revenue }), { posts: 0, clicks: 0, orders: 0, revenue: 0 });
  return <main className="subpage mk-page">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Social Auto Post analytics")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/social-auto-post/analytics" />
    <SubNav label={t("Social Auto Post")} items={autoPostSubNav} current="/admin/marketing/social-auto-post/analytics" />
    <nav className="mk-tabs" aria-label={t("Date range")}>
      {Object.keys(ranges).map((key) => <Link key={key} href={`/admin/marketing/social-auto-post/analytics?days=${key}`} aria-current={Number(key) === days ? "page" : undefined} className={Number(key) === days ? "is-current" : undefined}>{t("Last")}{" "}{key}{" "}{t("days")}</Link>)}
    </nav>
    <p>{t("Auto posts only. Clicks are people who opened the post's tracked link (link-preview bots excluded). Orders are paid orders that came from those clicks.")}</p>
    <section className="mk-stats" aria-label={t("Totals")}>
      <div className="mk-stat"><strong>{t.num(totals.posts)}</strong><span>{t("Posts")}</span></div>
      <div className="mk-stat"><strong>{t.num(totals.clicks)}</strong><span>{t("Clicks")}</span></div>
      <div className="mk-stat"><strong>{t.num(totals.orders)}</strong><span>{t("Orders")}</span></div>
      <div className="mk-stat"><strong>{t.money(totals.revenue)}</strong><span>{t("Order revenue")}</span></div>
    </section>
    <div className="mk-table-wrap">
      <table className="mk-table mk-analytics-table">
        <caption className="sr-only">{t("Posts, clicks and orders per platform, last")}{" "}{t.num(days)}{" "}{t("days")}</caption>
        <thead><tr><th scope="col">{t("Platform")}</th><th scope="col">{t("Posts")}</th><th scope="col">{t("Clicks")}</th><th scope="col">{t("Orders")}</th><th scope="col">{t("Revenue")}</th></tr></thead>
        <tbody>
          {all.map((row) => <tr key={row.platform}>
            <th scope="row" data-label="Platform">{row.name}{!row.available && <small className="mk-sub">{t("Not available")}</small>}</th>
            <td data-label="Posts">{t.num(row.posts)}</td>
            <td data-label="Clicks"><span className="mk-bar-cell"><span className="mk-bar" style={{ width: `${Math.round((row.clicks / max) * 100)}%` }} aria-hidden="true" />{t.num(row.clicks)}</span></td>
            <td data-label="Orders">{t.num(row.orders)}</td>
            <td data-label="Revenue">{t.money(row.revenue)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    <p><small>{t("All social traffic (manual posts and other sources) is in")}{" "}<Link href="/admin/social/analytics">{t("Social media → Analytics")}</Link>{" "}{t("and")}{" "}<Link href="/admin/marketing/traffic">{t("Social Media Traffic")}</Link>.</small></p>
  </main>;
}
