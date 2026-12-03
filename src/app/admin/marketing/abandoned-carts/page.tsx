import { PortalNavigation } from "@/components/PortalNavigation";
import { MarketingNav } from "@/components/MarketingNav";
import { MarketingSettingsForm } from "@/components/MarketingSettingsForm";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { marketingSettingsKey, parseMarketingSettings } from "@/lib/marketing-settings";
import { abandonedCartReport } from "@/lib/abandoned-carts-report";
import { isMarketingEmailConfigured } from "@/lib/marketing-resend";

export const dynamic = "force-dynamic";

/** Marketing → Abandoned Carts: reminders 24 h / 7 d / 14 d after the cart last changed. */
export default async function AbandonedCartsPage() {
  await requireAdmin();
  const [stored, report] = await Promise.all([
    prisma.siteSetting.findUnique({ where: { key: marketingSettingsKey }, select: { value: true } }),
    abandonedCartReport()
  ]);
  const settings = parseMarketingSettings(stored?.value ?? null);
  const active = settings.enabled && settings.abandonedCart.enabled;
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketing</span>
    <h1>Abandoned cart recovery</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/abandoned-carts" />
    <p>{active ? "On" : "Off"} — signed-in customers who leave items in their cart get “Items in your cart are waiting for you” emails (product image, name, price and a Checkout button) {settings.abandonedCart.firstHours} h, {Math.round(settings.abandonedCart.secondHours / 24)} days and {Math.round(settings.abandonedCart.thirdHours / 24)} days after the cart last changed, plus a browser notification if they allowed it. Reminders stop as soon as they order or change the cart, and are never sent to unsubscribed customers. Turn it on with “Enable marketing automation” and “Abandoned cart” below.</p>
    {!isMarketingEmailConfigured() && <p className="form-error">Email delivery is not configured (SMTP_* or RESEND_API_KEY + MARKETING_EMAIL_FROM).</p>}
    <div className="portal-grid">
      <article className="portal-card"><p>Open abandoned carts</p><strong>{report.open}</strong></article>
      <article className="portal-card"><p>Abandoned (30 days)</p><strong>{report.abandoned30}</strong></article>
      <article className="portal-card"><p>Recovered (30 days)</p><strong>{report.recovered30}</strong></article>
      <article className="portal-card"><p>Recovery rate</p><strong>{(report.recoveryRate * 100).toFixed(1)}%</strong></article>
      <article className="portal-card"><p>Revenue recovered after a reminder</p><strong>{formatCurrency(report.recoveredValue)}</strong></article>
    </div>
    <section className="portal-card" style={{ overflowX: "auto", margin: "12px 0" }}>
      <h2>Open carts</h2>
      <table style={{ width: "100%", fontSize: 13 }}><thead><tr style={{ textAlign: "left" }}><th>Customer</th><th>Cart since</th><th>Items</th><th>Value</th><th>Reminders sent</th><th>Emails</th></tr></thead>
        <tbody>{report.carts.map((cart) => <tr key={cart.revisionId}><td>{cart.email}{cart.name ? <><br /><small>{cart.name}</small></> : null}</td><td>{cart.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td><td>{cart.items}</td><td>{formatCurrency(cart.value)}</td><td>{cart.reminders} / 3</td><td>{cart.marketing ? "Subscribed" : "Unsubscribed"}</td></tr>)}
          {!report.carts.length && <tr><td colSpan={6}>No abandoned carts right now.</td></tr>}</tbody></table>
    </section>
    <MarketingSettingsForm initial={settings} />
  </main>;
}
