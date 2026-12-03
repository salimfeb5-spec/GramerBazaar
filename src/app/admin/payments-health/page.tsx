import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { getPayPalWebhookSetup, getStripeWebhookSetup, runPaymentHealthChecks, type CheckStatus } from "@/lib/payment-health";

export const dynamic = "force-dynamic";

const badge: Record<CheckStatus, { label: string; color: string }> = {
  ok: { label: "OK", color: "#1f7a4d" },
  warn: { label: "Check", color: "#a15c00" },
  fail: { label: "Fix", color: "#b42318" }
};

export default async function PaymentsHealthPage() {
  await requireAdmin();
  const checks = await runPaymentHealthChecks();
  const failing = checks.filter((check) => check.status === "fail").length;
  const webhook = getPayPalWebhookSetup();
  const stripeWebhook = getStripeWebhookSetup();
  const code = { fontFamily: "ui-monospace, monospace", background: "#f3f5f4", padding: "2px 6px", borderRadius: 4, wordBreak: "break-all" } as const;
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace operations</span>
    <h1>Payments health</h1>
    <PortalNavigation type="admin" />
    <p className={failing ? "form-error" : "notice"}>{failing ? `${failing} problem(s) block payments. Fix the red rows, then reload.` : "Stripe, PayPal, Venmo and Pay Later are configured for this deployment."}</p>
    <section className="portal-card" style={{ overflowX: "auto" }}>
      <table className="admin-payments-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}><th scope="col">Area</th><th scope="col">Check</th><th scope="col">Status</th><th scope="col">Detail</th></tr></thead>
        <tbody>{checks.map((check) => <tr key={`${check.area}-${check.name}`} style={{ borderTop: "1px solid #e2e8e4" }}>
          <td>{check.area}</td>
          <td>{check.name}</td>
          <td><strong style={{ color: badge[check.status].color }}>{badge[check.status].label}</strong></td>
          <td style={{ wordBreak: "break-word" }}>{check.detail}</td>
        </tr>)}</tbody>
      </table>
    </section>
    <section className="portal-card" aria-labelledby="stripe-webhook-setup" style={{ marginTop: 16, fontSize: 14 }}>
      <h2 id="stripe-webhook-setup">Stripe webhook setup</h2>
      <p>Card, Apple Pay and Google Pay orders are marked paid <strong>only</strong> when Stripe delivers <code style={code}>checkout.session.completed</code> to this app. A destination pointing anywhere else (for example the WordPress site URL <code style={code}>?amk_stripe_webhook=1</code>) never reaches it.</p>
      <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "6px 14px" }}>
        <dt>Endpoint URL</dt><dd><code style={code}>{stripeWebhook.url ?? "Set NEXTAUTH_URL first"}</code></dd>
        <dt>Vercel variable</dt><dd><code style={code}>{stripeWebhook.secretVar}</code> = that destination&apos;s signing secret (<code style={code}>whsec_…</code>)</dd>
        <dt>Optional</dt><dd><code style={code}>{stripeWebhook.connectSecretVar}</code> = signing secret of a second destination for “Connected accounts” events</dd>
        <dt>Stripe page</dt><dd><a href={stripeWebhook.dashboardUrl} target="_blank" rel="noreferrer">Stripe Dashboard → Workbench → Webhooks</a> (Live mode)</dd>
      </dl>
      <h3>Events — destination “Your account”</h3>
      <ul style={{ columns: 2, fontFamily: "ui-monospace, monospace", fontSize: 12 }}>{stripeWebhook.accountEvents.map((event) => <li key={event}>{event}</li>)}</ul>
      <h3>Events — destination “Connected accounts” (optional)</h3>
      <ul style={{ columns: 2, fontFamily: "ui-monospace, monospace", fontSize: 12 }}>{stripeWebhook.connectEvents.map((event) => <li key={event}>{event}</li>)}</ul>
      <h3>Steps</h3>
      <ol>
        <li>Stripe Dashboard (Live) → Workbench → Webhooks → <strong>Add destination</strong> → Events from <strong>Your account</strong> → select the events above → Webhook endpoint → URL <code style={code}>{stripeWebhook.url ?? ""}</code> (exact, including <code style={code}>www.</code>; Stripe does not follow redirects).</li>
        <li>Open the new destination → Signing secret → reveal → copy <code style={code}>whsec_…</code>.</li>
        <li>Vercel → Settings → Environment Variables → set <code style={code}>{stripeWebhook.secretVar}</code> (Production) to that value. A secret from a destination with another URL will not work. Redeploy.</li>
        <li>Optional: add a second destination with Events from <strong>Connected accounts</strong>, same URL, the connected-account events above, and put its secret in <code style={code}>{stripeWebhook.connectSecretVar}</code>.</li>
        <li>Leave the WordPress <code style={code}>?amk_stripe_webhook=1</code> destinations alone if the classifieds site still takes Stripe payments.</li>
      </ol>
      <h3>Send a test webhook</h3>
      <ol>
        <li>Stripe Dashboard → Workbench → Webhooks → open the destination for <code style={code}>{stripeWebhook.url ?? ""}</code> → <strong>Send test event</strong> (or <strong>⋯ → Send test event</strong>) → choose <code style={code}>checkout.session.completed</code>.</li>
        <li>Or with the Stripe CLI: <code style={code}>stripe trigger checkout.session.completed</code> (the event goes to every destination subscribed to it).</li>
        <li>Check the destination&apos;s <strong>Event deliveries</strong> tab: HTTP 200 = received. 400 = signing secret does not match this destination. 503 = secret not set in this deployment. 3xx/404 = wrong URL.</li>
        <li>Reload this page: “Last webhook received” shows the event type and time. A test event has no GramerBazaar order, so it is answered 200 and logged as “ignored” without changing any order.</li>
      </ol>
    </section>
    <section className="portal-card" aria-labelledby="paypal-webhook-setup" style={{ marginTop: 16, fontSize: 14 }}>
      <h2 id="paypal-webhook-setup">PayPal webhook setup {webhook.configured ? "(configured)" : "(required)"}</h2>
      <p>The app verifies PayPal events with a <strong>Webhook ID</strong> only — PayPal has no webhook secret. The ID must belong to the webhook registered for the URL below, in the same PayPal app (the one whose client ID is in Vercel) and the same mode (<strong>{webhook.environment}</strong>).</p>
      <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "6px 14px" }}>
        <dt>Webhook URL</dt><dd><code style={code}>{webhook.url ?? "Set NEXTAUTH_URL first"}</code></dd>
        <dt>Vercel variable</dt><dd><code style={code}>{webhook.envVar}</code> (Production environment) = the Webhook ID shown by PayPal</dd>
        <dt>PayPal page</dt><dd><a href={webhook.dashboardUrl} target="_blank" rel="noreferrer">developer.paypal.com → Apps &amp; Credentials</a> → switch to <strong>{webhook.environment === "live" ? "Live" : "Sandbox"}</strong> → open your REST app → Webhooks → Add Webhook</dd>
      </dl>
      <h3>Events to subscribe</h3>
      <ul style={{ columns: 2, fontFamily: "ui-monospace, monospace", fontSize: 12 }}>{webhook.events.map((event) => <li key={event}>{event}</li>)}</ul>
      <h3>Steps</h3>
      <ol>
        <li>Open the PayPal page above, switch to {webhook.environment === "live" ? "Live" : "Sandbox"} and open the app whose Client ID matches <code style={code}>NEXT_PUBLIC_PAYPAL_CLIENT_ID</code>.</li>
        <li>Under Webhooks click Add Webhook, paste the Webhook URL exactly (including <code style={code}>www.</code> if shown — PayPal does not follow redirects), tick the events above, and save.</li>
        <li>Copy the Webhook ID PayPal shows for it.</li>
        <li>Vercel → Project → Settings → Environment Variables → add <code style={code}>{webhook.envVar}</code> for Production with that ID.</li>
        <li>Redeploy (environment variables apply to new deployments only), then reload this page: the rows “Webhook registered in PayPal” and “Webhook id matches” should be OK.</li>
      </ol>
    </section>
  </main>;
}
