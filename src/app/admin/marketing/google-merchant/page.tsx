import Link from "next/link";
import { GoogleMerchantAdmin } from "@/components/GoogleMerchantAdmin";
import { PortalNavigation } from "@/components/PortalNavigation";
import { feedHealth, suggestGoogleCategory } from "@/lib/google-merchant";
import { loadMerchantSettings, prismaMerchantStore } from "@/lib/google-merchant-feed";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { absoluteUrl } from "@/lib/seo";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";

export const dynamic = "force-dynamic";

const healthLabels = { NOT_CHECKED: "Not checked yet", HEALTHY: "Healthy", NEEDS_ATTENTION: "Needs attention", UNHEALTHY: "Unhealthy", DISABLED: "Disabled" } as const;
const when = (value: string | null) => value ? new Date(value).toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE }) : "Never";

export default async function GoogleMerchantPage() {
  await requireAdmin();
  const [settings, status, categories] = await Promise.all([
    loadMerchantSettings(prisma),
    prismaMerchantStore(prisma).load(),
    prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } })
  ]);
  const summary = status.summary;
  const health = feedHealth(settings, summary);
  const issues = summary ? Object.entries(summary.byIssue).sort((a, b) => b[1].count - a[1].count) : [];
  const feeds = ["xml", "json", "csv"].map((format) => ({ format, url: absoluteUrl(`/api/merchant/feed/products.${format}`) }));
  return <main className="subpage">
    <h1>Google Merchant Center</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/marketing">Back to marketing</Link></p>
    <section className="form-card">
      <h2>Feed status</h2>
      <p>Feed health: <strong>{healthLabels[health]}</strong> · Merchant ID: {settings.merchantId || "not set"} · Account: {settings.accountStatus.replaceAll("_", " ").toLowerCase()}</p>
      <p>Last refresh (validation): {when(status.lastRefreshAt)} · Last feed fetch: {when(status.lastFetchAt)}{status.run ? ` · Refresh in progress (${status.run.total} products checked)` : ""}</p>
      <p>Feed URLs (add one as a scheduled fetch in Merchant Center; add <code>?vendor=slug</code> for one vendor):</p>
      <ul>{feeds.map((feed) => <li key={feed.format}><code>{feed.url}</code></li>)}</ul>
      <p>The feed is generated live from current product, price and inventory data, so edits appear on the next fetch (cached up to 15 minutes). Google-side approval results are not imported; the statuses below describe feed eligibility on this site.</p>
    </section>
    <section className="form-card">
      <h2>Reports</h2>
      {summary ? <>
        <p>Checked {when(summary.completedAt)} · Products: {summary.total}</p>
        <ul>
          <li>Exported (approved): {summary.exported}</li>
          <li>Pending: {summary.pending}</li>
          <li>Rejected: {summary.rejected}</li>
          <li>Products missing data: {summary.missingData}</li>
          <li>Feed warnings: {summary.warningCount}</li>
          <li>Feed errors: {summary.errorCount}</li>
        </ul>
        {issues.length ? <table><thead><tr><th>Issue</th><th>Type</th><th>Products</th><th>Recommendation</th></tr></thead><tbody>
          {issues.map(([code, issue]) => <tr key={code}><td>{issue.message}</td><td>{issue.severity}</td><td>{issue.count}</td><td>{issue.recommendation}</td></tr>)}
        </tbody></table> : <p>No issues found.</p>}
        {summary.samples.length ? <>
          <h3>Products not exported (first {summary.samples.length})</h3>
          <table><thead><tr><th>Product</th><th>Status</th><th>Reasons</th></tr></thead><tbody>
            {summary.samples.map((sample) => <tr key={sample.id}><td>{sample.name}</td><td>{sample.status.toLowerCase()}</td><td>{sample.reasons.join(" ")}</td></tr>)}
          </tbody></table>
        </> : null}
      </> : <p>No validation has run yet. Use &ldquo;Refresh &amp; validate now&rdquo; below; hourly refreshes run automatically.</p>}
    </section>
    <GoogleMerchantAdmin initial={settings} categories={categories.map((category) => ({ ...category, suggestion: suggestGoogleCategory(category.name) }))} />
  </main>;
}
