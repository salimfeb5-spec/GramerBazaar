import Link from "next/link";
import { GoogleMerchantAdmin } from "@/components/GoogleMerchantAdmin";
import { PortalNavigation } from "@/components/PortalNavigation";
import { feedHealth, suggestGoogleCategory } from "@/lib/google-merchant";
import { loadMerchantSettings, prismaMerchantStore } from "@/lib/google-merchant-feed";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { absoluteUrl } from "@/lib/seo";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { getT } from "@/lib/i18n/server";
import type { Translate } from "@/lib/i18n/translate";

export const dynamic = "force-dynamic";

const healthLabels = { NOT_CHECKED: "Not checked yet", HEALTHY: "Healthy", NEEDS_ATTENTION: "Needs attention", UNHEALTHY: "Unhealthy", DISABLED: "Disabled" } as const;
const when = (t: Translate, value: string | null) => value ? t.date(value, { dateStyle: "medium", timeStyle: "short" }) : t("Never");

export default async function GoogleMerchantPage() {
  const t = await getT();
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
    <h1>{t("Google Merchant Center")}</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/marketing">{t("Back to marketing")}</Link></p>
    <section className="form-card">
      <h2>{t("Feed status")}</h2>
      <p>{t("Feed health:")}{" "}<strong>{t(healthLabels[health])}</strong>{" "}{t("· Merchant ID:")}{" "}{settings.merchantId || t("not set")}{" "}{t("· Account:")}{" "}{settings.accountStatus.replaceAll("_", " ").toLowerCase()}</p>
      <p>{t("Last refresh (validation):")}{" "}{when(t, status.lastRefreshAt)}{" "}{t("· Last feed fetch:")}{" "}{when(t, status.lastFetchAt)}{status.run ? ` · Refresh in progress (${status.run.total} products checked)` : ""}</p>
      <p>{t("Feed URLs (add one as a scheduled fetch in Merchant Center; add")}{" "}<code>?vendor=slug</code>{" "}{t("for one vendor):")}</p>
      <ul>{feeds.map((feed) => <li key={feed.format}><code>{feed.url}</code></li>)}</ul>
      <p>{t("The feed is generated live from current product, price and inventory data, so edits appear on the next fetch (cached up to 15 minutes). Google-side approval results are not imported; the statuses below describe feed eligibility on this site.")}</p>
    </section>
    <section className="form-card">
      <h2>{t("Reports")}</h2>
      {summary ? <>
        <p>{t("Checked")}{" "}{when(t, summary.completedAt)}{" "}{t("· Products:")}{" "}{t.num(summary.total)}</p>
        <ul>
          <li>{t("Exported (approved):")}{" "}{t.num(summary.exported)}</li>
          <li>{t("Pending:")}{" "}{t.num(summary.pending)}</li>
          <li>{t("Rejected:")}{" "}{t.num(summary.rejected)}</li>
          <li>{t("Products missing data:")}{" "}{t.num(summary.missingData)}</li>
          <li>{t("Feed warnings:")}{" "}{t.num(summary.warningCount)}</li>
          <li>{t("Feed errors:")}{" "}{t.num(summary.errorCount)}</li>
        </ul>
        {issues.length ? <table><thead><tr><th>{t("Issue")}</th><th>{t("Type")}</th><th>{t("Products")}</th><th>{t("Recommendation")}</th></tr></thead><tbody>
          {issues.map(([code, issue]) => <tr key={code}><td>{issue.message}</td><td>{issue.severity}</td><td>{t.num(issue.count)}</td><td>{issue.recommendation}</td></tr>)}
        </tbody></table> : <p>{t("No issues found.")}</p>}
        {summary.samples.length ? <>
          <h3>{t("Products not exported (first")}{" "}{t.num(summary.samples.length)})</h3>
          <table><thead><tr><th>{t("Product")}</th><th>{t("Status")}</th><th>{t("Reasons")}</th></tr></thead><tbody>
            {summary.samples.map((sample) => <tr key={sample.id}><td>{sample.name}</td><td>{t.status(sample.status, sample.status.toLowerCase())}</td><td>{sample.reasons.join(" ")}</td></tr>)}
          </tbody></table>
        </> : null}
      </> : <p>{t("No validation has run yet. Use “Refresh & validate now” below; hourly refreshes run automatically.")}</p>}
    </section>
    <GoogleMerchantAdmin initial={settings} categories={categories.map((category) => ({ ...category, suggestion: suggestGoogleCategory(category.name) }))} />
  </main>;
}
