import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { MarketingNav } from "@/components/MarketingNav";
import { requireAdmin } from "@/lib/portal-access";
import { formatCurrency } from "@/lib/currency";
import { anonymousVisitorCount, audienceCounts, audienceLabels, audienceMembers, AUDIENCES, type Audience } from "@/lib/audiences";
import { sourceLabel } from "@/lib/analytics-report";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/** Marketing → Audience Manager: retargeting segments built automatically from first-party data. */
export default async function AudiencesPage({ searchParams }: { searchParams: Promise<{ segment?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const requested = (await searchParams).segment;
  const segment: Audience = AUDIENCES.find((value) => value === requested) ?? "VISITORS";
  const [counts, members, anonymous] = await Promise.all([
    audienceCounts(),
    audienceMembers(segment, { limit: 200 }),
    anonymousVisitorCount()
  ]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Audience Manager")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/audiences" />
    <p>{t("Segments update automatically. Only signed-in customers have an email address;")}{" "}{t.num(anonymous)}{" "}{t("anonymous visitors in the last 90 days are counted in Analytics but cannot be emailed. “Marketable” = verified email and marketing emails not unsubscribed.")}</p>
    <div className="portal-grid">
      {AUDIENCES.map((audience) => <Link key={audience} href={`/admin/marketing/audiences?segment=${audience}`} className="portal-card" style={{ outline: audience === segment ? "2px solid var(--primary-dark)" : undefined }}>
        <p>{t(audienceLabels[audience])}</p>
        <strong>{t.num(counts[audience].total)}</strong> <small>({t.num(counts[audience].marketable)}{" "}{t("marketable)")}</small>
      </Link>)}
    </div>
    <section className="portal-card" style={{ overflowX: "auto", marginTop: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <h2 style={{ margin: 0 }}>{t(audienceLabels[segment])}</h2>
        <a className="button-outline" href={`/api/admin/marketing/audiences?segment=${segment}`} download>{t("Export CSV")}</a>
      </div>
      <table style={{ width: "100%", fontSize: 13, marginTop: 8 }}>
        <thead><tr style={{ textAlign: "left" }}><th>{t("Email")}</th><th>{t("Name")}</th><th>{t("Last visit")}</th><th>{t("Last product viewed")}</th><th>{t("Source")}</th><th>{t("Orders")}</th><th>{t("Spend")}</th><th>{t("Emails")}</th></tr></thead>
        <tbody>{members.map((member) => <tr key={member.userId} style={{ borderTop: "1px solid #e2e8e4" }}>
          <td>{member.email}</td><td>{member.name ?? ""}</td><td>{member.lastVisit ? member.lastVisit.toISOString().slice(0, 10) : "—"}</td>
          <td>{member.lastProductViewed ?? "—"}</td><td>{member.source ? sourceLabel(member.source) : "—"}</td>
          <td>{t.num(member.totalOrders)}</td><td>{t.money(member.totalSpend)}</td><td>{member.marketingEmailsEnabled ? t("Subscribed") : t("Unsubscribed")}</td>
        </tr>)}
          {!members.length && <tr><td colSpan={8}>{t("Nobody in this segment yet.")}</td></tr>}</tbody>
      </table>
      {members.length === 200 && <p><small>{t("Showing the 200 most recent. Export CSV for the full list.")}</small></p>}
    </section>
  </main>;
}
