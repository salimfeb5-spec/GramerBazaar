import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { MarketingNav } from "@/components/MarketingNav";
import { getMarketingDeliveryStatistics } from "@/lib/marketing-statistics";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { analyticsSummary, rangeStart, trafficSources } from "@/lib/analytics-report";
import { abandonedCartReport } from "@/lib/abandoned-carts-report";
import { audienceCounts } from "@/lib/audiences";
import { isMarketingEmailConfigured } from "@/lib/marketing-resend";
import { isPushConfigured } from "@/lib/push";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/** Admin → Marketing: one dashboard for analytics, audiences, cart recovery, campaigns, push and traffic. */
export default async function MarketingAdminPage() {
  const t = await getT();
  await requireAdmin();
  const start = rangeStart("30d");
  const [summary, sources, carts, audiences, statistics, campaigns, subscribers] = await Promise.all([
    analyticsSummary(start), trafficSources(start), abandonedCartReport(), audienceCounts(), getMarketingDeliveryStatistics(),
    prisma.marketingCampaign.count({ where: { enabled: true } }),
    prisma.pushSubscription.count({ where: { failureCount: { lt: 5 } } })
  ]);
  const cards: Array<[string, string, string, string]> = [
    ["/admin/analytics", "Analytics", `${t.num(summary.visitors)} visitors · ${summary.orders} orders`, `${(summary.conversionRate * 100).toFixed(1)}% conversion (30 days)`],
    ["/admin/marketing/audiences", "Audience Manager", `${audiences.PREVIOUS_BUYERS.total} buyers · ${audiences.CART_ABANDONERS.total} cart abandoners`, `${audiences.VISITORS.total} identified visitors`],
    ["/admin/marketing/abandoned-carts", "Abandoned Carts", `${carts.open} open · ${carts.recovered30} recovered`, `${t.money(carts.recoveredValue)} recovered (30 days)`],
    ["/admin/marketing/campaigns", "Email Campaigns", `${campaigns} active campaign(s)`, isMarketingEmailConfigured() ? "Email delivery ready" : "Email delivery not configured"],
    ["/admin/marketing/push", "Push Notifications", `${subscribers} subscribed browser(s)`, isPushConfigured() ? "Push ready" : "Push not configured (VAPID keys)"],
    ["/admin/marketing/traffic", "Social Media Traffic", sources.slice(0, 3).map((row) => `${row.label} ${row.clicks}`).join(" · ") || "No visits yet", "Clicks, visitors, orders, revenue per source"],
    ["/admin/marketing/conversions", "Conversion Tracking", `${summary.orders} orders · ${t.money(summary.revenue)}`, "Orders with their traffic source"]
  ];
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Marketing dashboard")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing" />
    <p>{t("All data is first-party (stored in the GramerBazaar database) — no Facebook Pixel or Google Analytics required.")}</p>
    <div className="portal-grid">
      {cards.map(([href, title, line1, line2]) => <Link key={href} href={href} className="portal-card"><h2 style={{ fontSize: 18 }}>{t(title)}</h2><p><strong>{line1}</strong></p><p><small>{line2}</small></p></Link>)}
    </div>
    <section className="portal-card" style={{ marginTop: 16 }}>
      <h2>{t("Email delivery statistics")}</h2>
      <p>{t("Counts are unique emails. Opens and clicks are reported by Resend only (not available with plain SMTP).")}</p>
      {statistics.length === 0 ? <p>{t("No marketing emails sent yet.")}</p> : statistics.map((row) => <div key={row.campaign}>
        <h3 style={{ fontSize: 15 }}>{row.campaign}</h3>
        <p>{t("Sent:")}{" "}{t.num(row.sent)}{" "}{t("· Delivered:")}{" "}{t.num(row.delivered)}{" "}{t("· Opened:")}{" "}{t.num(row.opened)}{" "}{t("· Clicked:")}{" "}{t.num(row.clicked)}{" "}{t("· Bounced:")}{" "}{t.num(row.bounced)}{" "}{t("· Complained:")}{" "}{t.num(row.complained)}</p>
      </div>)}
    </section>
  </main>;
}
