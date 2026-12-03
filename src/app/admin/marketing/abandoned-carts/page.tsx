import { PortalNavigation } from "@/components/PortalNavigation";
import { MarketingNav } from "@/components/MarketingNav";
import { MarketingSettingsForm } from "@/components/MarketingSettingsForm";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { marketingSettingsKey, parseMarketingSettings } from "@/lib/marketing-settings";
import { abandonedCartReport } from "@/lib/abandoned-carts-report";
import { isMarketingEmailConfigured } from "@/lib/marketing-resend";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/** Marketing → Abandoned Carts: reminders 24 h / 7 d / 14 d after the cart last changed. */
export default async function AbandonedCartsPage() {
  const t = await getT();
  await requireAdmin();
  const [stored, report] = await Promise.all([
    prisma.siteSetting.findUnique({ where: { key: marketingSettingsKey }, select: { value: true } }),
    abandonedCartReport()
  ]);
  const settings = parseMarketingSettings(stored?.value ?? null);
  const active = settings.enabled && settings.abandonedCart.enabled;
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Abandoned cart recovery")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/abandoned-carts" />
    <p>{active ? t("On") : t("Off")}{" "}{t("— signed-in customers who leave items in their cart get “Items in your cart are waiting for you” emails (product image, name, price and a Checkout button)")}{" "}{t.num(settings.abandonedCart.firstHours)} h, {t.num(Math.round(settings.abandonedCart.secondHours / 24))}{" "}{t("days and")}{" "}{t.num(Math.round(settings.abandonedCart.thirdHours / 24))}{" "}{t("days after the cart last changed, plus a browser notification if they allowed it. Reminders stop as soon as they order or change the cart, and are never sent to unsubscribed customers. Turn it on with “Enable marketing automation” and “Abandoned cart” below.")}</p>
    {!isMarketingEmailConfigured() && <p className="form-error">{t("Email delivery is not configured (SMTP_* or RESEND_API_KEY + MARKETING_EMAIL_FROM).")}</p>}
    <div className="portal-grid">
      <article className="portal-card"><p>{t("Open abandoned carts")}</p><strong>{t.num(report.open)}</strong></article>
      <article className="portal-card"><p>{t("Abandoned (30 days)")}</p><strong>{t.num(report.abandoned30)}</strong></article>
      <article className="portal-card"><p>{t("Recovered (30 days)")}</p><strong>{t.num(report.recovered30)}</strong></article>
      <article className="portal-card"><p>{t("Recovery rate")}</p><strong>{t.digits((report.recoveryRate * 100).toFixed(1))}%</strong></article>
      <article className="portal-card"><p>{t("Revenue recovered after a reminder")}</p><strong>{t.money(report.recoveredValue)}</strong></article>
    </div>
    <section className="portal-card" style={{ overflowX: "auto", margin: "12px 0" }}>
      <h2>{t("Open carts")}</h2>
      <table style={{ width: "100%", fontSize: 13 }}><thead><tr style={{ textAlign: "left" }}><th>{t("Customer")}</th><th>{t("Cart since")}</th><th>{t("Items")}</th><th>{t("Value")}</th><th>{t("Reminders sent")}</th><th>{t("Emails")}</th></tr></thead>
        <tbody>{report.carts.map((cart) => <tr key={cart.revisionId}><td>{cart.email}{cart.name ? <><br /><small>{cart.name}</small></> : null}</td><td>{cart.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td><td>{t.num(cart.items)}</td><td>{t.money(cart.value)}</td><td>{t.num(cart.reminders)} / 3</td><td>{cart.marketing ? t("Subscribed") : t("Unsubscribed")}</td></tr>)}
          {!report.carts.length && <tr><td colSpan={6}>{t("No abandoned carts right now.")}</td></tr>}</tbody></table>
    </section>
    <MarketingSettingsForm initial={settings} />
  </main>;
}
