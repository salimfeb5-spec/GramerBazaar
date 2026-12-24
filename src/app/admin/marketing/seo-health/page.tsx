import Link from "next/link";
import { MarketingNav } from "@/components/MarketingNav";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { seoHealth } from "@/lib/seo-health";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const icon = { ok: "✅", warn: "⚠️", fail: "❌" } as const;

/** Admin → Marketing → SEO Health (read-only). */
export default async function SeoHealthPage() {
  const t = await getT();
  await requireAdmin();
  const checks = await seoHealth(prisma);
  const warnings = checks.filter((check) => check.status !== "ok").length;
  return <main className="subpage mk-page">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("SEO Health")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/seo-health" />
    <p className="subpage-lead">{t("A read-only checklist of things that help search engines understand GramerBazaar. Fixing them improves how products appear in search, but no tool can guarantee a ranking or the first page of Google.")}</p>
    <p><strong>{warnings ? t("{count} items need attention.", { count: warnings }) : t("Everything checked looks good.")}</strong> · <a href="/sitemap.xml" target="_blank" rel="noreferrer">/sitemap.xml</a> · <a href="/robots.txt" target="_blank" rel="noreferrer">/robots.txt</a></p>
    {checks.map((check) => <section className="form-card" key={check.id}>
      <h2>{icon[check.status]} {t(check.label)}{typeof check.count === "number" ? ` · ${t.num(check.count)}` : ""}</h2>
      <p>{t(check.detail)}</p>
      {check.examples?.length ? <ul>{check.examples.map((example) => <li key={example.href}><Link href={example.href}>{example.name}</Link></li>)}</ul> : null}
    </section>)}
  </main>;
}
