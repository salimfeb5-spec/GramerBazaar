import Link from "next/link";
import { MarketingNav } from "@/components/MarketingNav";
import { PortalNavigation } from "@/components/PortalNavigation";
import { SocialAutoPostQueue } from "@/components/SocialAutoPost";
import { SubNav } from "@/components/SubNav";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { autoPostSubNav, closedStatuses, failedStatuses, pendingStatuses, queueCounts, queueRows } from "@/lib/social-auto-post-view";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const tabs = {
  pending: { label: "Pending", statuses: pendingStatuses, empty: "No pending posts. Approved products that match the strategy appear here." },
  published: { label: "Published", statuses: ["PUBLISHED" as const], empty: "Nothing has been published yet." },
  failed: { label: "Failed", statuses: failedStatuses, empty: "No failed posts." },
  closed: { label: "Cancelled / rejected", statuses: closedStatuses, empty: "No cancelled or rejected posts." }
};

/** Admin → Marketing → Social Auto Post → Queue: Pending / Published / Failed posts. */
export default async function SocialAutoPostQueuePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const { tab: requested } = await searchParams;
  const tab = requested && requested in tabs ? requested as keyof typeof tabs : "pending";
  const [rows, counts] = await Promise.all([queueRows(prisma, tabs[tab].statuses), queueCounts(prisma)]);
  const count = { pending: counts.pending, published: counts.published, failed: counts.failed, closed: counts.closed };
  return <main className="subpage mk-page">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Social post queue")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/social-auto-post/queue" />
    <SubNav label={t("Social Auto Post")} items={autoPostSubNav} current="/admin/marketing/social-auto-post/queue" />
    <nav className="mk-tabs" aria-label={t("Queue status")}>
      {(Object.keys(tabs) as Array<keyof typeof tabs>).map((key) => <Link key={key} href={`/admin/marketing/social-auto-post/queue?tab=${key}`} aria-current={key === tab ? "page" : undefined} className={key === tab ? "is-current" : undefined}>
        {tabs[key].label} <span className="mk-count">{t.num(count[key])}</span>
      </Link>)}
    </nav>
    <SocialAutoPostQueue rows={rows} empty={tabs[tab].empty} />
  </main>;
}
