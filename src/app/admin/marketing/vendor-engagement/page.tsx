import { AutomationControls } from "@/components/AutomationControls";
import { MarketingNav } from "@/components/MarketingNav";
import { PortalNavigation } from "@/components/PortalNavigation";
import { isMarketingEmailConfigured } from "@/lib/marketing-resend";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { buildEngagementEmail, engagementSubjects, loadVendorEngagementSettings, subjectForWeek, vendorEngagementStats } from "@/lib/vendor-engagement";
import { daysAgo } from "@/lib/date-range";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { getT } from "@/lib/i18n/server";
import type { Translate } from "@/lib/i18n/translate";

export const dynamic = "force-dynamic";

const pct = (value: number) => `${Math.round(value * 100)}%`;
const when = (t: Translate, value: Date | null) => value ? t.date(value, { dateStyle: "medium", timeStyle: "short" }) : "—";

/** Admin → Marketing → Vendor Engagement: weekly "keep your store active" emails. */
export default async function VendorEngagementPage() {
  const t = await getT();
  await requireAdmin();
  const from = daysAgo(30);
  const [settings, stats, recent, eligible, optedOut] = await Promise.all([
    loadVendorEngagementSettings(prisma),
    vendorEngagementStats(prisma, from),
    prisma.vendorEngagementEmail.findMany({ orderBy: { sentAt: "desc" }, take: 25, select: { id: true, recipient: true, subject: true, status: true, error: true, sentAt: true, openedAt: true, clickedAt: true, productCount: true, vendor: { select: { name: true } } } }),
    prisma.vendor.count({ where: { isApproved: true, engagementEmailsEnabled: true, user: { isActive: true } } }),
    prisma.vendor.count({ where: { engagementEmailsEnabled: false } })
  ]);
  const preview = buildEngagementEmail({ vendorName: "Rahim", storeName: "Dhaka Crafts", productCount: 12, activeCount: 10, pendingCount: 2, subject: subjectForWeek(), trackingId: "ve_previewpreviewpreview", vendorId: "preview" });
  return <main className="subpage mk-page">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Vendor engagement")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/vendor-engagement" />
    <p className="subpage-lead">{t("Weekly motivation emails that remind sellers to add new inventory. Every 7 days each approved vendor gets one email with their store name, product count and an")}{" "}<strong>{t("Open Vendor Dashboard")}</strong>{" "}{t("button.")}</p>
    {!isMarketingEmailConfigured() && <p className="notice" role="alert">{t("Email delivery is not configured (SMTP_* or RESEND_API_KEY). Emails cannot be sent until it is.")}</p>}
    <AutomationControls endpoint="/api/admin/marketing/vendor-engagement" enabled={settings.enabled} enabledLabel={t("Weekly vendor motivation emails")} />
    <section className="mk-stats" aria-label={t("Last 30 days")}>
      <div className="mk-stat"><strong>{t.num(stats.sent)}</strong><span>{t("Sent (30 days)")}</span></div>
      <div className="mk-stat"><strong>{t.num(stats.opened)}</strong><span>{t("Opened ·")}{" "}{pct(stats.openRate)}</span></div>
      <div className="mk-stat"><strong>{t.num(stats.clicked)}</strong><span>{t("Clicked ·")}{" "}{pct(stats.clickRate)}</span></div>
      <div className="mk-stat"><strong>{t.num(eligible)}</strong><span>{t("Vendors receiving")}{optedOut ? ` · ${optedOut} opted out` : ""}</span></div>
    </section>
    <section className="form-card">
      <h2>{t("What vendors receive")}</h2>
      <p>{t("Sent to the vendor's sign-in email and their verified secondary notification email. Subjects rotate weekly:")}{" "}{engagementSubjects.map((subject) => `“${subject}”`).join(", ")}{t(". This week:")}{" "}<strong>{subjectForWeek()}</strong></p>
      <p>{t("The button opens")}{" "}<code>https://gramerbazaar.com/vendor</code>{t(". Signed-out vendors go to the login page first and come straight back to the dashboard. Every email has a “Stop these weekly emails” link.")}</p>
      <iframe title={t("Vendor engagement email preview")} srcDoc={preview.html} className="mk-email-preview" sandbox="allow-same-origin" />
    </section>
    <section aria-labelledby="recent-heading">
      <h2 id="recent-heading">{t("Recent emails")}</h2>
      {recent.length === 0 ? <p className="mk-empty">{t("No emails sent yet. They go out with the daily job (")}<code>/api/cron/vendor-engagement</code>{t(") or “Run now”.")}</p> : <div className="mk-table-wrap"><table className="mk-table">
        <thead><tr><th scope="col">{t("Vendor")}</th><th scope="col">{t("Recipient")}</th><th scope="col">{t("Subject")}</th><th scope="col">{t("Sent")}</th><th scope="col">{t("Opened")}</th><th scope="col">{t("Clicked")}</th></tr></thead>
        <tbody>{recent.map((row) => <tr key={row.id}>
          <td data-label="Vendor">{row.vendor.name}<small className="mk-sub">{t.num(row.productCount)}{" "}{t("products")}</small></td>
          <td data-label="Recipient">{row.recipient}</td>
          <td data-label="Subject">{row.subject}</td>
          <td data-label="Sent">{row.status === "SENT" ? when(t, row.sentAt) : <span className="mk-pill mk-pill-bad">{row.status === "FAILED" ? t("Failed") : row.status}</span>}{row.error && <small className="mk-sub mk-error-text">{row.error}</small>}</td>
          <td data-label="Opened">{when(t, row.openedAt)}</td>
          <td data-label="Clicked">{when(t, row.clickedAt)}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  </main>;
}
