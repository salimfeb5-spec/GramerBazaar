import { AutomationControls } from "@/components/AutomationControls";
import { MarketingNav } from "@/components/MarketingNav";
import { PortalNavigation } from "@/components/PortalNavigation";
import { isMarketingEmailConfigured } from "@/lib/marketing-resend";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { buildReviewRequestEmail, loadReviewRequestSettings, reviewDelayChoices, reviewRequestStats } from "@/lib/review-requests";
import { daysAgo } from "@/lib/date-range";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";

export const dynamic = "force-dynamic";

const pct = (value: number) => `${Math.round(value * 100)}%`;
const when = (value: Date | null) => value ? value.toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE, dateStyle: "medium", timeStyle: "short" }) : "—";
const statusText: Record<string, string> = { SENT: "Sent", FAILED: "Failed", SKIPPED: "Skipped", SENDING: "Sending" };

/** Admin → Marketing → Review Requests: automatic "How was your purchase?" emails after delivery. */
export default async function ReviewRequestsPage() {
  await requireAdmin();
  const from = daysAgo(30);
  const [settings, stats, recent, sample] = await Promise.all([
    loadReviewRequestSettings(prisma),
    reviewRequestStats(prisma, from),
    prisma.reviewRequest.findMany({
      orderBy: { createdAt: "desc" }, take: 25,
      select: { id: true, status: true, error: true, sentAt: true, openedAt: true, clickedAt: true, usedAt: true, reviewsSubmitted: true, recipients: true, order: { select: { orderNumber: true, _count: { select: { items: true } } } } }
    }),
    prisma.product.findMany({ where: { approvalStatus: "APPROVED", status: "ACTIVE" }, orderBy: { createdAt: "desc" }, take: 2, select: { name: true, image: true } })
  ]);
  const preview = buildReviewRequestEmail({ customerName: "Sarah", orderNumber: "MUB-1048", items: sample.length ? sample : [{ name: "Handwoven Jute Tote", image: null }], token: "preview", trackingId: "rr_previewpreviewpreview", userId: "preview" });
  return <main className="subpage mk-page">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketing</span>
    <h1>Review requests</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/review-requests" />
    <p className="subpage-lead">After an order is delivered, the customer gets one email: <strong>“How was your purchase from GramerBazaar?”</strong> with each product and a Write a Review button that opens the review page directly — no searching, no sign-in.</p>
    {!isMarketingEmailConfigured() && <p className="notice" role="alert">Email delivery is not configured (SMTP_* or RESEND_API_KEY). Emails cannot be sent until it is.</p>}
    <AutomationControls endpoint="/api/admin/marketing/review-requests" enabled={settings.enabled} enabledLabel="Review emails" delayDays={settings.delayDays} delayChoices={[...reviewDelayChoices]} />
    <section className="mk-stats" aria-label="Last 30 days">
      <div className="mk-stat"><strong>{stats.sent}</strong><span>Emails sent (30 days)</span></div>
      <div className="mk-stat"><strong>{pct(stats.openRate)}</strong><span>Open rate · {stats.opened} opened</span></div>
      <div className="mk-stat"><strong>{pct(stats.conversionRate)}</strong><span>Review conversion · {stats.converted} orders</span></div>
      <div className="mk-stat"><strong>{stats.reviews}</strong><span>Reviews submitted</span></div>
    </section>
    <section className="form-card">
      <h2>Rules</h2>
      <ul>
        <li>Sent {settings.delayDays} day{settings.delayDays === 1 ? "" : "s"} after delivery is confirmed (all shipments in the order delivered). Orders delivered more than 30 days ago are not emailed.</li>
        <li>One email per order, listing every product the customer has not reviewed yet. Multi-product orders are reviewed on one page.</li>
        <li>Only verified purchasers: the link is tied to the customer and the paid, delivered order. It is random, stored hashed, works once and expires after 30 days.</li>
        <li>Reviews go into the normal moderation queue (Admin → Reviews) before they appear on product pages.</li>
        <li>Customers can opt out with the link in the email; marketing unsubscribes are separate, so guest buyers also receive it.</li>
      </ul>
      <iframe title="Review request email preview" srcDoc={preview.html} className="mk-email-preview" sandbox="allow-same-origin" />
    </section>
    <section aria-labelledby="recent-heading">
      <h2 id="recent-heading">Recent requests</h2>
      {recent.length === 0 ? <p className="mk-empty">No review requests yet. They are sent by the daily job (<code>/api/cron/review-requests</code>) or “Run now”.</p> : <div className="mk-table-wrap"><table className="mk-table">
        <thead><tr><th scope="col">Order</th><th scope="col">Status</th><th scope="col">Sent</th><th scope="col">Opened</th><th scope="col">Reviewed</th></tr></thead>
        <tbody>{recent.map((row) => <tr key={row.id}>
          <td data-label="Order">{row.order.orderNumber}<small className="mk-sub">{row.order._count.items} item(s) · {row.recipients.length} address(es)</small></td>
          <td data-label="Status"><span className={`mk-pill ${row.status === "SENT" ? "mk-pill-good" : row.status === "FAILED" ? "mk-pill-bad" : "mk-pill-muted"}`}>{statusText[row.status] ?? row.status}</span>{row.error && <small className="mk-sub">{row.error}</small>}</td>
          <td data-label="Sent">{when(row.sentAt)}</td>
          <td data-label="Opened">{when(row.openedAt)}</td>
          <td data-label="Reviewed">{row.usedAt ? `${when(row.usedAt)} · ${row.reviewsSubmitted} review(s)` : "—"}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  </main>;
}
