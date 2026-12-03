import { AdminAction } from "@/components/AdminAction";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { AffiliateWindowForm } from "@/components/AffiliateWindowForm";
import { loadAffiliateWindowDays } from "@/lib/affiliate-visit";
import { getT } from "@/lib/i18n/server";

export default async function AdminAffiliatesPage() {
  const t = await getT();
  await requireAdmin();
  const [affiliates, total, active, totals, windowDays] = await Promise.all([
    prisma.user.findMany({
      where: { role: "AFFILIATE" },
      select: { id: true, name: true, email: true, isActive: true, emailVerified: true, createdAt: true, _count: { select: { affiliateLinks: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100
    }),
    prisma.user.count({ where: { role: "AFFILIATE" } }),
    prisma.user.count({ where: { role: "AFFILIATE", isActive: true } }),
    prisma.affiliateLink.aggregate({ where: { user: { role: "AFFILIATE" } }, _count: { _all: true }, _sum: { clicks: true } }),
    loadAffiliateWindowDays(prisma)
  ]);
  return <main className="subpage">
    <h1>{t("Affiliate accounts")}</h1>
    <PortalNavigation type="admin" />
    <p className="notice">{t("Qualifying new Stripe orders accrue affiliate earnings. Approved earnings are paid through Stripe Connect; manage transfers under Affiliate payouts.")}</p>
    <section className="portal-grid" aria-label={t("Affiliate summary")}>
      <article className="portal-card"><p>{t("Affiliate accounts")}</p><strong>{t.num(total)}</strong></article>
      <article className="portal-card"><p>{t("Active accounts")}</p><strong>{t.num(active)}</strong></article>
      <article className="portal-card"><p>{t("Links")}</p><strong>{t.num(totals._count._all)}</strong></article>
      <article className="portal-card"><p>{t("Recorded visits")}</p><strong>{t.num(totals._sum.clicks ?? 0)}</strong></article>
    </section>
    <AffiliateWindowForm initialDays={windowDays} />
    <p>{t("Visits include repeat and automated requests. Showing the latest 100 affiliate accounts.")}</p>
    {affiliates.length === 0 ? <p>{t("No affiliate accounts.")}</p> : affiliates.map((affiliate) => <article className="portal-card" key={affiliate.id}>
      <h2>{affiliate.name ?? t("Unnamed affiliate")}</h2>
      <p>{affiliate.email ?? t("No email")} · {affiliate.isActive ? t("Active") : t("Disabled")} · {affiliate.emailVerified ? t("Email verified") : t("Email unverified")} · {t.num(affiliate._count.affiliateLinks)}{" "}{t("links")}</p>
      <AdminAction endpoint={`/api/admin/users/${affiliate.id}`} label={affiliate.isActive ? t("Disable account") : t("Enable account")} update={{ isActive: !affiliate.isActive }} />
    </article>)}
  </main>;
}
