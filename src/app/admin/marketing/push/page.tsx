import { PortalNavigation } from "@/components/PortalNavigation";
import { MarketingNav } from "@/components/MarketingNav";
import { CampaignManager } from "@/components/CampaignManager";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { audienceLabels, AUDIENCES } from "@/lib/audiences";
import { campaignRows } from "@/lib/campaign-rows";
import { isMarketingEmailConfigured } from "@/lib/marketing-resend";
import { isPushConfigured } from "@/lib/push";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/** Marketing → Push Notifications: subscribers and push campaigns (promotions, new vendors, price drops). */
export default async function PushPage() {
  const t = await getT();
  await requireAdmin();
  const [campaigns, total, signedIn] = await Promise.all([
    campaignRows(["PUSH", "BOTH"]),
    prisma.pushSubscription.count({ where: { failureCount: { lt: 5 } } }),
    prisma.pushSubscription.count({ where: { failureCount: { lt: 5 }, userId: { not: null } } })
  ]);
  const ready = isPushConfigured();
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Push notifications")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/push" />
    <div className="portal-grid">
      <article className="portal-card"><p>{t("Status")}</p><strong>{ready ? t("Ready") : t("Not configured")}</strong></article>
      <article className="portal-card"><p>{t("Subscribed browsers")}</p><strong>{t.num(total)}</strong></article>
      <article className="portal-card"><p>{t("Signed-in subscribers")}</p><strong>{t.num(signedIn)}</strong></article>
    </div>
    {!ready && <section className="portal-card" style={{ margin: "12px 0" }}>
      <h2>{t("Turn on push notifications")}</h2>
      <ol>
        <li>{t("On your computer run")}{" "}<code>npx web-push generate-vapid-keys</code>.</li>
        <li>{t("Vercel → Settings → Environment Variables (Production):")}{" "}<code>NEXT_PUBLIC_VAPID_PUBLIC_KEY</code>{" "}{t("= Public Key,")}{" "}<code>VAPID_PRIVATE_KEY</code>{" "}{t("= Private Key,")}{" "}<code>VAPID_SUBJECT</code> = <code>mailto:your-support-email</code>.</li>
        <li>{t("Redeploy. Visitors then see “Get order updates & deals”; customers can also turn it on in Account → Notifications.")}</li>
      </ol>
    </section>}
    <p>{t("Automatic notifications (no setup needed once keys are set): order shipped, order delivered, refunds and return updates, cart reminders. Use campaigns below for promotions, price drops and new vendors. iPhone / iPad users must add GramerBazaar to their Home Screen (iOS 16.4+) to receive notifications.")}</p>
    <CampaignManager
      campaigns={campaigns}
      defaultChannel="PUSH"
      channels={[{ value: "PUSH", label: "Push notification" }, { value: "BOTH", label: "Push + email" }]}
      audiences={[{ value: "ALL_SUBSCRIBERS", label: "All notification subscribers" }, ...AUDIENCES.map((value) => ({ value, label: audienceLabels[value] }))]}
      emailReady={isMarketingEmailConfigured()}
      pushReady={ready}
    />
  </main>;
}
