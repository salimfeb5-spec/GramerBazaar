import Link from "next/link";
import { MarketingNav } from "@/components/MarketingNav";
import { PortalNavigation } from "@/components/PortalNavigation";
import { SocialAutoPostPicker, SocialAutoPostSettingsForm, SocialPlatformCards, type SelectableProduct } from "@/components/SocialAutoPost";
import { SubNav } from "@/components/SubNav";
import { getAIProviderConfiguration } from "@/lib/ai-provider";
import { imageUrl } from "@/lib/catalog";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { loadAutoPostSettings, platformNames, strategyLabels, type AutoPostPlatform } from "@/lib/social-auto-post";
import { autoPostSubNav, platformCards, queueCounts } from "@/lib/social-auto-post-view";
import { parseSocialSettings, socialSettingsKey } from "@/lib/social-settings";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const xMessages: Record<string, [string, boolean]> = {
  connected: ["X connected. Turn it on below to include it in auto posting.", false],
  missing_scopes: ["X connected, but write permissions are missing. In the X Developer Portal set the app to “Read and write”, then reconnect.", true],
  not_configured: ["X is not configured. Set X_CLIENT_ID, X_CLIENT_SECRET and SOCIAL_TOKEN_ENCRYPTION_KEY.", true],
  denied: ["X access was not granted.", true],
  invalid_state: ["The X sign-in expired or was invalid. Try again.", true],
  connect_failed: ["X could not be connected. Check the app keys and callback URL.", true]
};

export default async function SocialAutoPostPage({ searchParams }: { searchParams: Promise<{ q?: string; x?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const { q = "", x } = await searchParams;
  const query = q.trim().slice(0, 100);
  const [settings, socialStored, ai, platforms, counts, products, skips] = await Promise.all([
    loadAutoPostSettings(prisma),
    prisma.siteSetting.findUnique({ where: { key: socialSettingsKey }, select: { value: true } }),
    getAIProviderConfiguration(),
    platformCards(prisma),
    queueCounts(prisma),
    prisma.product.findMany({
      where: { approvalStatus: "APPROVED", status: "ACTIVE", isActive: true, ...(query ? { name: { contains: query, mode: "insensitive" as const } } : {}) },
      orderBy: [{ isFeatured: "desc" }, { reviewedAt: "desc" }], take: 12,
      select: { id: true, name: true, image: true, isFeatured: true, vendor: { select: { name: true } }, socialPosts: { where: { autoPost: true }, select: { account: { select: { platform: true } } } } }
    }),
    prisma.socialAutoPostSkip.findMany({ orderBy: { updatedAt: "desc" }, take: 8, select: { platform: true, reason: true, updatedAt: true, product: { select: { name: true } } } })
  ]);
  const publishingOn = parseSocialSettings(socialStored?.value).enabled;
  const selectable: SelectableProduct[] = products.map((product) => ({
    id: product.id, name: product.name, vendor: product.vendor?.name ?? null, image: product.image ? imageUrl(product.image) : null, featured: product.isFeatured,
    posted: [...new Set(product.socialPosts.map((post) => platformNames[post.account.platform as AutoPostPlatform] ?? post.account.platform))]
  }));
  const banner = x ? xMessages[x] : undefined;
  return <main className="subpage mk-page">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Social Auto Post")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/social-auto-post" />
    <SubNav label={t("Social Auto Post")} items={autoPostSubNav} current="/admin/marketing/social-auto-post" />
    <p className="subpage-lead">{t("When you approve a product, GramerBazaar posts it to the connected Facebook Page, Instagram Business and X accounts — once per platform, with a tracked link so clicks and orders show in Analytics.")}</p>
    {banner && <p role={banner[1] ? "alert" : "status"} className={banner[1] ? "notice" : "mk-feedback"}>{banner[0]}</p>}

    <section className="mk-stats" aria-label={t("Queue summary")}>
      <Link href="/admin/marketing/social-auto-post/queue?tab=pending" className="mk-stat"><strong>{t.num(counts.pending)}</strong><span>{t("Pending posts")}</span></Link>
      <Link href="/admin/marketing/social-auto-post/queue?tab=published" className="mk-stat"><strong>{t.num(counts.published)}</strong><span>{t("Published posts")}</span></Link>
      <Link href="/admin/marketing/social-auto-post/queue?tab=failed" className="mk-stat"><strong>{t.num(counts.failed)}</strong><span>{t("Failed posts")}</span></Link>
      <div className="mk-stat"><strong>{settings.enabled ? t("ON") : t("OFF")}</strong><span>{t(strategyLabels[settings.strategy])}</span></div>
    </section>

    <SocialPlatformCards platforms={platforms} />
    <SocialAutoPostSettingsForm settings={settings} aiConfigured={ai.configured} publishingOn={publishingOn} />
    <SocialAutoPostPicker products={selectable} query={query} />

    {skips.length > 0 && <section className="form-card" aria-labelledby="skips-heading">
      <h2 id="skips-heading">{t("Waiting to be posted")}</h2>
      <p>{t("These products matched the strategy but could not be posted yet. They are retried on every run once fixed.")}</p>
      <ul className="mk-skip-list">{skips.map((skip) => <li key={`${skip.product.name}-${skip.platform}`}><strong>{skip.product.name}</strong> · {platformNames[skip.platform as AutoPostPlatform] ?? skip.platform}: {t.status(skip.reason)}</li>)}</ul>
    </section>}

    <section className="form-card" aria-labelledby="how-heading">
      <h2 id="how-heading">{t("How it runs")}</h2>
      <ul>
        <li>{t("Posts are published by the scheduled job")}{" "}<code>/api/cron/social</code>{t(". It is in")}{" "}<code>vercel.json</code>{" "}{t("(daily on the Vercel Hobby plan). For the 1-hour delay to be exact, run it every 15–60 minutes: on Vercel Pro change its schedule to")}{" "}<code>*/15 * * * *</code>{t(", or call it from an external scheduler with the header")}{" "}<code>Authorization: Bearer CRON_SECRET</code>{t(". “Run now” above does the same work immediately.")}</li>
        <li>{t("A product is never posted twice to the same platform. Cancelled or failed posts are not recreated automatically — use Retry in the Queue.")}</li>
        <li>{t("Temporary errors and rate limits are retried automatically (up to 3 attempts, increasing delays). Every attempt is logged on the post.")}</li>
        <li>{t("X setup: X Developer Portal → app → User authentication settings: OAuth 2.0, type “Web App”, permissions “Read and write”, callback")}{" "}<code>{`${process.env.NEXT_PUBLIC_SITE_URL ?? "https://gramerbazaar.com"}/api/admin/social/x/callback`}</code>{t(". Then set")}{" "}<code>X_CLIENT_ID</code>{" "}{t("and")}{" "}<code>X_CLIENT_SECRET</code>{" "}{t("in Vercel and redeploy.")}</li>
      </ul>
    </section>
  </main>;
}
