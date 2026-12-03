import { AdminAction } from "@/components/AdminAction";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { AffiliateWindowForm } from "@/components/AffiliateWindowForm";
import { loadAffiliateWindowDays } from "@/lib/affiliate-visit";

export default async function AdminAffiliatesPage() {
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
    <h1>Affiliate accounts</h1>
    <PortalNavigation type="admin" />
    <p className="notice">Qualifying new Stripe orders accrue affiliate earnings. Approved earnings are paid through Stripe Connect; manage transfers under Affiliate payouts.</p>
    <section className="portal-grid" aria-label="Affiliate summary">
      <article className="portal-card"><p>Affiliate accounts</p><strong>{total}</strong></article>
      <article className="portal-card"><p>Active accounts</p><strong>{active}</strong></article>
      <article className="portal-card"><p>Links</p><strong>{totals._count._all}</strong></article>
      <article className="portal-card"><p>Recorded visits</p><strong>{totals._sum.clicks ?? 0}</strong></article>
    </section>
    <AffiliateWindowForm initialDays={windowDays} />
    <p>Visits include repeat and automated requests. Showing the latest 100 affiliate accounts.</p>
    {affiliates.length === 0 ? <p>No affiliate accounts.</p> : affiliates.map((affiliate) => <article className="portal-card" key={affiliate.id}>
      <h2>{affiliate.name ?? "Unnamed affiliate"}</h2>
      <p>{affiliate.email ?? "No email"} · {affiliate.isActive ? "Active" : "Disabled"} · {affiliate.emailVerified ? "Email verified" : "Email unverified"} · {affiliate._count.affiliateLinks} links</p>
      <AdminAction endpoint={`/api/admin/users/${affiliate.id}`} label={affiliate.isActive ? "Disable account" : "Enable account"} update={{ isActive: !affiliate.isActive }} />
    </article>)}
  </main>;
}
