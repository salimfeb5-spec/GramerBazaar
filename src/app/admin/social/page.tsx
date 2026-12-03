import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { SocialAdmin, type SocialConnectionView } from "@/components/SocialAdmin";
import { metaSetupStatus } from "@/lib/meta-config";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getSocialOverview } from "@/lib/social-connection";
import { parseSocialSettings, socialSettingsKey } from "@/lib/social-settings";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const messages: Record<string, string> = {
  not_configured: "Meta is not fully configured. Check the setup checklist below.",
  denied: "Meta access was not granted.",
  invalid_state: "The Meta sign-in expired or was invalid. Try connecting again.",
  connect_failed: "Meta could not be connected. Check the app settings and try again."
};

export default async function SocialAdminPage({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const { error, connected } = await searchParams;
  const [overview, stored] = await Promise.all([
    getSocialOverview(prisma),
    prisma.siteSetting.findUnique({ where: { key: socialSettingsKey }, select: { value: true } })
  ]);
  const setup = metaSetupStatus();
  const ready = setup.appId && setup.appSecret && setup.siteUrl && setup.encryptionKey && Boolean(setup.graphVersion);
  const connection: SocialConnectionView | null = overview ? {
    status: overview.status,
    scopes: overview.scopes,
    tokenExpiresAt: overview.tokenExpiresAt?.toISOString() ?? null,
    lastCheckedAt: overview.lastCheckedAt?.toISOString() ?? null,
    lastError: overview.lastError,
    connectedBy: overview.connectedBy.name ?? overview.connectedBy.email ?? "Admin",
    accounts: overview.accounts.map((account) => ({ ...account, lastCheckedAt: account.lastCheckedAt?.toISOString() ?? null }))
  } : null;
  const item = (label: string, ok: boolean) => <li key={label}>{ok ? "✓" : "✗"} {t(label)}</li>;
  return <main className="subpage">
    <h1>{t("Social media")}</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/marketing">{t("Back to marketing")}</Link> · <Link href="/admin/social/templates">{t("Templates")}</Link> · <Link href="/admin/social/drafts">{t("Drafts")}</Link> · <Link href="/admin/social/queue">{t("Approval queue")}</Link>{" "}{t("·")}{" "}<Link href="/admin/social/analytics">{t("Analytics")}</Link></p>
    {connected && <p role="status">{t("Meta connected. Review the accounts below and enable the ones to use.")}</p>}
    {error && <p role="alert" className="notice">{messages[error] ?? t("Something went wrong.")}</p>}
    <section className="form-card">
      <h2>{t("Setup checklist")}</h2>
      <ul>
        {item("META_APP_ID", setup.appId)}
        {item("META_APP_SECRET", setup.appSecret)}
        {item("NEXT_PUBLIC_SITE_URL", setup.siteUrl)}
        {item("META_GRAPH_VERSION (latest stable in the Meta Developer Dashboard)", Boolean(setup.graphVersion))}
        {item("SOCIAL_TOKEN_ENCRYPTION_KEY (32 bytes, base64)", setup.encryptionKey)}
      </ul>
      <p>{t("Graph API version:")}{" "}{setup.graphVersion ?? t("not set")}</p>
      {setup.redirectUri && <p>{t("Add this OAuth redirect URI to the Meta app:")}{" "}<code>{setup.redirectUri}</code></p>}
    </section>
    <SocialAdmin connection={connection} settings={parseSocialSettings(stored?.value)} ready={ready} />
  </main>;
}
