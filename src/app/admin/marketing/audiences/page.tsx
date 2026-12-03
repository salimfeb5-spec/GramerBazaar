import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { MarketingNav } from "@/components/MarketingNav";
import { requireAdmin } from "@/lib/portal-access";
import { formatCurrency } from "@/lib/currency";
import { anonymousVisitorCount, audienceCounts, audienceLabels, audienceMembers, AUDIENCES, type Audience } from "@/lib/audiences";
import { sourceLabel } from "@/lib/analytics-report";

export const dynamic = "force-dynamic";

/** Marketing → Audience Manager: retargeting segments built automatically from first-party data. */
export default async function AudiencesPage({ searchParams }: { searchParams: Promise<{ segment?: string }> }) {
  await requireAdmin();
  const requested = (await searchParams).segment;
  const segment: Audience = AUDIENCES.find((value) => value === requested) ?? "VISITORS";
  const [counts, members, anonymous] = await Promise.all([
    audienceCounts(),
    audienceMembers(segment, { limit: 200 }),
    anonymousVisitorCount()
  ]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketing</span>
    <h1>Audience Manager</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/audiences" />
    <p>Segments update automatically. Only signed-in customers have an email address; {anonymous.toLocaleString()} anonymous visitors in the last 90 days are counted in Analytics but cannot be emailed. “Marketable” = verified email and marketing emails not unsubscribed.</p>
    <div className="portal-grid">
      {AUDIENCES.map((audience) => <Link key={audience} href={`/admin/marketing/audiences?segment=${audience}`} className="portal-card" style={{ outline: audience === segment ? "2px solid var(--primary-dark)" : undefined }}>
        <p>{audienceLabels[audience]}</p>
        <strong>{counts[audience].total}</strong> <small>({counts[audience].marketable} marketable)</small>
      </Link>)}
    </div>
    <section className="portal-card" style={{ overflowX: "auto", marginTop: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <h2 style={{ margin: 0 }}>{audienceLabels[segment]}</h2>
        <a className="button-outline" href={`/api/admin/marketing/audiences?segment=${segment}`} download>Export CSV</a>
      </div>
      <table style={{ width: "100%", fontSize: 13, marginTop: 8 }}>
        <thead><tr style={{ textAlign: "left" }}><th>Email</th><th>Name</th><th>Last visit</th><th>Last product viewed</th><th>Source</th><th>Orders</th><th>Spend</th><th>Emails</th></tr></thead>
        <tbody>{members.map((member) => <tr key={member.userId} style={{ borderTop: "1px solid #e2e8e4" }}>
          <td>{member.email}</td><td>{member.name ?? ""}</td><td>{member.lastVisit ? member.lastVisit.toISOString().slice(0, 10) : "—"}</td>
          <td>{member.lastProductViewed ?? "—"}</td><td>{member.source ? sourceLabel(member.source) : "—"}</td>
          <td>{member.totalOrders}</td><td>{formatCurrency(member.totalSpend)}</td><td>{member.marketingEmailsEnabled ? "Subscribed" : "Unsubscribed"}</td>
        </tr>)}
          {!members.length && <tr><td colSpan={8}>Nobody in this segment yet.</td></tr>}</tbody>
      </table>
      {members.length === 200 && <p><small>Showing the 200 most recent. Export CSV for the full list.</small></p>}
    </section>
  </main>;
}
