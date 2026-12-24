import { MarketingNav } from "@/components/MarketingNav";
import { PortalNavigation } from "@/components/PortalNavigation";
import { isMarketingEmailConfigured } from "@/lib/marketing-resend";
import { requireAdmin } from "@/lib/portal-access";
import { isOwnerRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { CUSTOMER_REMINDER_SUBJECT, REMINDER_INTERVAL_DAYS, VENDOR_REMINDER_SUBJECT, buildCustomerReminder, buildVendorReminder, emailReminderStats, loadEmailReminderSettings, nextReminderCycleStart, reminderSendingAllowed } from "@/lib/email-reminders";
import { getT } from "@/lib/i18n/server";
import type { Translate } from "@/lib/i18n/translate";
import { EmailReminderControls } from "./EmailReminderControls";

export const dynamic = "force-dynamic";

const when = (t: Translate, value: Date | null) => value ? t.date(value, { dateStyle: "medium", timeStyle: "short" }) : "—";

/** Admin → Marketing → Email Reminders (every 3 days; OFF by default; Master Admin controls). */
export default async function EmailRemindersPage() {
  const t = await getT();
  const session = await requireAdmin();
  const canEdit = isOwnerRole(session.user.role);
  const [settings, stats, recent] = await Promise.all([
    loadEmailReminderSettings(prisma),
    emailReminderStats(prisma),
    prisma.emailReminderLog.findMany({ orderBy: { updatedAt: "desc" }, take: 30, select: { id: true, audience: true, recipient: true, status: true, attempts: true, error: true, sentAt: true, updatedAt: true } })
  ]);
  const next = nextReminderCycleStart();
  const anyOn = settings.customerEnabled || settings.vendorEnabled;
  const customerPreview = buildCustomerReminder({ name: "Rahim", userId: "preview", email: "preview@gramerbazaar.com", products: [{ name: "Nakshi Kantha", slug: "preview", price: 1450 }] });
  const vendorPreview = buildVendorReminder({ name: "Karim", storeName: "Dhaka Crafts", vendorId: "preview", productCount: 0 });
  const card = (label: string, data: typeof stats.customers, on: boolean, subject: string) => <section className="form-card">
    <h2>{label} · {on ? t("ON") : t("OFF")}</h2>
    <p>{t("Subject")}: <strong>{subject}</strong></p>
    <div className="mk-stats">
      <div className="mk-stat"><strong>{when(t, data.lastSentAt)}</strong><span>{t("Last sent")}</span></div>
      <div className="mk-stat"><strong>{on ? when(t, next) : "—"}</strong><span>{t("Next scheduled")}</span></div>
      <div className="mk-stat"><strong>{t.num(data.sent)}</strong><span>{t("Sent (30 days)")}</span></div>
      <div className="mk-stat"><strong>{t.num(data.failed)}</strong><span>{t("Failed (30 days)")}</span></div>
      <div className="mk-stat"><strong>{t.num(data.unsubscribed)}</strong><span>{t("Unsubscribed")}</span></div>
      <div className="mk-stat"><strong>{t.num(data.eligible)}</strong><span>{t("Eligible accounts")}</span></div>
      <div className="mk-stat"><strong>{on ? t.num(data.remaining) : "—"}</strong><span>{t("Still to send this cycle")}</span></div>
      {data.unknown ? <div className="mk-stat"><strong>{t.num(data.unknown)}</strong><span>{t("Interrupted, not resent")}</span></div> : null}
    </div>
  </section>;
  return <main className="subpage mk-page">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Email Reminders")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/email-reminders" />
    <p className="subpage-lead">{t("A reminder every {days} days: customers see new products, vendors are invited to add products. Unsubscribed, disabled, unverified, guest and test accounts are skipped, and nobody gets more than one per {days} days.", { days: REMINDER_INTERVAL_DAYS })}</p>
    {!isMarketingEmailConfigured() && <p className="notice" role="alert">{t("Email delivery is not configured (SMTP_* or RESEND_API_KEY). Emails cannot be sent until it is.")}</p>}
    {!reminderSendingAllowed() && <p className="notice" role="status">{t("This is not the production site: reminder runs are logged as DRY RUN and no real emails are sent.")}</p>}
    <p>{t("The job runs every hour and sends in batches until everyone due in the current 3-day cycle has their reminder. Each person gets at most one per cycle; failed sends are retried up to 3 times.")}</p>
    {!anyOn && <p className="notice" role="status">{t("Reminders are OFF. Nothing is sent until the Master Admin turns a switch on.")}</p>}
    <EmailReminderControls customerEnabled={settings.customerEnabled} vendorEnabled={settings.vendorEnabled} canEdit={canEdit} />
    {card(t("Customer reminders"), stats.customers, settings.customerEnabled, CUSTOMER_REMINDER_SUBJECT)}
    {card(t("Vendor reminders"), stats.vendors, settings.vendorEnabled, VENDOR_REMINDER_SUBJECT)}
    <section className="form-card">
      <h2>{t("Preview")}</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
        <iframe title={t("Customer reminder preview")} srcDoc={customerPreview.html} className="mk-email-preview" sandbox="allow-same-origin" />
        <iframe title={t("Vendor reminder preview")} srcDoc={vendorPreview.html} className="mk-email-preview" sandbox="allow-same-origin" />
      </div>
    </section>
    <section>
      <h2>{t("Delivery log")}</h2>
      {recent.length === 0 ? <p className="mk-empty">{t("No reminders yet. They go out with the hourly job once a switch is on.")}</p> : <div className="mk-table-wrap"><table className="mk-table">
        <thead><tr><th scope="col">{t("Audience")}</th><th scope="col">{t("Recipient")}</th><th scope="col">{t("Status")}</th><th scope="col">{t("Attempts")}</th><th scope="col">{t("When")}</th></tr></thead>
        <tbody>{recent.map((row) => <tr key={row.id}>
          <td data-label="Audience">{row.audience === "CUSTOMER" ? t("Customer") : t("Vendor")}</td>
          <td data-label="Recipient">{row.recipient}</td>
          <td data-label="Status">{row.status}{row.error && <small className="mk-sub mk-error-text">{row.error}</small>}</td>
          <td data-label="Attempts">{t.num(row.attempts)}</td>
          <td data-label="When">{when(t, row.sentAt ?? row.updatedAt)}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  </main>;
}
