import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { getPayPalWebhookSetup, getStripeWebhookSetup, runPaymentHealthChecks, type CheckStatus } from "@/lib/payment-health";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const badge: Record<CheckStatus, { label: string; color: string }> = {
  ok: { label: "OK", color: "#1f7a4d" },
  warn: { label: "Check", color: "#a15c00" },
  fail: { label: "Fix", color: "#b42318" }
};

export default async function PaymentsHealthPage() {
  const t = await getT();
  // Payment Settings: Master Admin only.
  await requireAdmin({ owner: true });
  const checks = await runPaymentHealthChecks();
  const failing = checks.filter((check) => check.status === "fail").length;
  const webhook = getPayPalWebhookSetup();
  const stripeWebhook = getStripeWebhookSetup();
  const code = { fontFamily: "ui-monospace, monospace", background: "#f3f5f4", padding: "2px 6px", borderRadius: 4, wordBreak: "break-all" } as const;
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Payments health")}</h1>
    <PortalNavigation type="admin" />
    <p className={failing ? "form-error" : "notice"}>{failing ? `${failing} problem(s) block payments. Fix the red rows, then reload.` : t("Stripe, PayPal, Venmo and Pay Later are configured for this deployment.")}</p>
    <section className="portal-card" style={{ overflowX: "auto" }}>
      <table className="admin-payments-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}><th scope="col">{t("Area")}</th><th scope="col">{t("Check")}</th><th scope="col">{t("Status")}</th><th scope="col">{t("Detail")}</th></tr></thead>
        <tbody>{checks.map((check) => <tr key={`${check.area}-${check.name}`} style={{ borderTop: "1px solid #e2e8e4" }}>
          <td>{check.area}</td>
          <td>{check.name}</td>
          <td><strong style={{ color: badge[check.status].color }}>{badge[check.status].label}</strong></td>
          <td style={{ wordBreak: "break-word" }}>{check.detail}</td>
        </tr>)}</tbody>
      </table>
    </section>
    <section className="portal-card" aria-labelledby="stripe-webhook-setup" style={{ marginTop: 16, fontSize: 14 }}>
      <h2 id="stripe-webhook-setup">{t("Stripe webhook setup")}</h2>
      <p>{t("Card, Apple Pay and Google Pay orders are marked paid")}{" "}<strong>{t("only")}</strong>{" "}{t("when Stripe delivers")}{" "}<code style={code}>checkout.session.completed</code>{" "}{t("to this app. A destination pointing anywhere else (for example the WordPress site URL")}{" "}<code style={code}>?amk_stripe_webhook=1</code>{t(") never reaches it.")}</p>
      <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "6px 14px" }}>
        <dt>{t("Endpoint URL")}</dt><dd><code style={code}>{stripeWebhook.url ?? t("Set NEXTAUTH_URL first")}</code></dd>
        <dt>{t("Vercel variable")}</dt><dd><code style={code}>{stripeWebhook.secretVar}</code>{" "}{t("= that destination's signing secret (")}<code style={code}>whsec_…</code>)</dd>
        <dt>{t("Optional")}</dt><dd><code style={code}>{stripeWebhook.connectSecretVar}</code>{" "}{t("= signing secret of a second destination for “Connected accounts” events")}</dd>
        <dt>{t("Stripe page")}</dt><dd><a href={stripeWebhook.dashboardUrl} target="_blank" rel="noreferrer">{t("Stripe Dashboard → Workbench → Webhooks")}</a>{" "}{t("(Live mode)")}</dd>
      </dl>
      <h3>{t("Events — destination “Your account”")}</h3>
      <ul style={{ columns: 2, fontFamily: "ui-monospace, monospace", fontSize: 12 }}>{stripeWebhook.accountEvents.map((event) => <li key={event}>{event}</li>)}</ul>
      <h3>{t("Events — destination “Connected accounts” (optional)")}</h3>
      <ul style={{ columns: 2, fontFamily: "ui-monospace, monospace", fontSize: 12 }}>{stripeWebhook.connectEvents.map((event) => <li key={event}>{event}</li>)}</ul>
      <h3>{t("Steps")}</h3>
      <ol>
        <li>{t("Stripe Dashboard (Live) → Workbench → Webhooks →")}{" "}<strong>{t("Add destination")}</strong>{" "}{t("→ Events from")}{" "}<strong>{t("Your account")}</strong>{" "}{t("→ select the events above → Webhook endpoint → URL")}{" "}<code style={code}>{stripeWebhook.url ?? ""}</code>{" "}{t("(exact, including")}{" "}<code style={code}>www.</code>{t("; Stripe does not follow redirects).")}</li>
        <li>{t("Open the new destination → Signing secret → reveal → copy")}{" "}<code style={code}>whsec_…</code>.</li>
        <li>{t("Vercel → Settings → Environment Variables → set")}{" "}<code style={code}>{stripeWebhook.secretVar}</code>{" "}{t("(Production) to that value. A secret from a destination with another URL will not work. Redeploy.")}</li>
        <li>{t("Optional: add a second destination with Events from")}{" "}<strong>{t("Connected accounts")}</strong>{t(", same URL, the connected-account events above, and put its secret in")}{" "}<code style={code}>{stripeWebhook.connectSecretVar}</code>.</li>
        <li>{t("Leave the WordPress")}{" "}<code style={code}>?amk_stripe_webhook=1</code>{" "}{t("destinations alone if the classifieds site still takes Stripe payments.")}</li>
      </ol>
      <h3>{t("Send a test webhook")}</h3>
      <ol>
        <li>{t("Stripe Dashboard → Workbench → Webhooks → open the destination for")}{" "}<code style={code}>{stripeWebhook.url ?? ""}</code> → <strong>{t("Send test event")}</strong>{" "}{t("(or")}{" "}<strong>{t("⋯ → Send test event")}</strong>{t(") → choose")}{" "}<code style={code}>checkout.session.completed</code>.</li>
        <li>{t("Or with the Stripe CLI:")}{" "}<code style={code}>stripe trigger checkout.session.completed</code>{" "}{t("(the event goes to every destination subscribed to it).")}</li>
        <li>{t("Check the destination's")}{" "}<strong>{t("Event deliveries")}</strong>{" "}{t("tab: HTTP 200 = received. 400 = signing secret does not match this destination. 503 = secret not set in this deployment. 3xx/404 = wrong URL.")}</li>
        <li>{t("Reload this page: “Last webhook received” shows the event type and time. A test event has no GramerBazaar order, so it is answered 200 and logged as “ignored” without changing any order.")}</li>
      </ol>
    </section>
    <section className="portal-card" aria-labelledby="paypal-webhook-setup" style={{ marginTop: 16, fontSize: 14 }}>
      <h2 id="paypal-webhook-setup">{t("PayPal webhook setup")}{" "}{webhook.configured ? t("(configured)") : t("(required)")}</h2>
      <p>{t("The app verifies PayPal events with a")}{" "}<strong>{t("Webhook ID")}</strong>{" "}{t("only — PayPal has no webhook secret. The ID must belong to the webhook registered for the URL below, in the same PayPal app (the one whose client ID is in Vercel) and the same mode (")}<strong>{webhook.environment}</strong>).</p>
      <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "6px 14px" }}>
        <dt>{t("Webhook URL")}</dt><dd><code style={code}>{webhook.url ?? t("Set NEXTAUTH_URL first")}</code></dd>
        <dt>{t("Vercel variable")}</dt><dd><code style={code}>{webhook.envVar}</code>{" "}{t("(Production environment) = the Webhook ID shown by PayPal")}</dd>
        <dt>{t("PayPal page")}</dt><dd><a href={webhook.dashboardUrl} target="_blank" rel="noreferrer">{t("developer.paypal.com → Apps & Credentials")}</a>{" "}{t("→ switch to")}{" "}<strong>{webhook.environment === "live" ? t("Live") : t("Sandbox")}</strong>{" "}{t("→ open your REST app → Webhooks → Add Webhook")}</dd>
      </dl>
      <h3>{t("Events to subscribe")}</h3>
      <ul style={{ columns: 2, fontFamily: "ui-monospace, monospace", fontSize: 12 }}>{webhook.events.map((event) => <li key={event}>{event}</li>)}</ul>
      <h3>{t("Steps")}</h3>
      <ol>
        <li>{t("Open the PayPal page above, switch to")}{" "}{webhook.environment === "live" ? t("Live") : t("Sandbox")}{" "}{t("and open the app whose Client ID matches")}{" "}<code style={code}>NEXT_PUBLIC_PAYPAL_CLIENT_ID</code>.</li>
        <li>{t("Under Webhooks click Add Webhook, paste the Webhook URL exactly (including")}{" "}<code style={code}>www.</code>{" "}{t("if shown — PayPal does not follow redirects), tick the events above, and save.")}</li>
        <li>{t("Copy the Webhook ID PayPal shows for it.")}</li>
        <li>{t("Vercel → Project → Settings → Environment Variables → add")}{" "}<code style={code}>{webhook.envVar}</code>{" "}{t("for Production with that ID.")}</li>
        <li>{t("Redeploy (environment variables apply to new deployments only), then reload this page: the rows “Webhook registered in PayPal” and “Webhook id matches” should be OK.")}</li>
      </ol>
    </section>
  </main>;
}
