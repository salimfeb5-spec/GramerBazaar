import { PortalNavigation } from "@/components/PortalNavigation";
import { MarketingNav } from "@/components/MarketingNav";
import { CampaignManager } from "@/components/CampaignManager";
import { requireAdmin } from "@/lib/portal-access";
import { audienceLabels, AUDIENCES } from "@/lib/audiences";
import { campaignRows } from "@/lib/campaign-rows";
import { isMarketingEmailConfigured } from "@/lib/marketing-resend";
import { isPushConfigured } from "@/lib/push";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/** Marketing → Email Campaigns (daily / weekly / bi-weekly / monthly or once). */
export default async function CampaignsPage() {
  const t = await getT();
  await requireAdmin();
  const campaigns = await campaignRows(["EMAIL", "BOTH"]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketing")}</span>
    <h1>{t("Email campaigns")}</h1>
    <PortalNavigation type="admin" />
    <MarketingNav current="/admin/marketing/campaigns" />
    <p>{t("Campaigns go to an Audience Manager segment. Scheduled campaigns are sent by the daily marketing job (00:00 UTC); “Send now” sends immediately. Only customers who did not unsubscribe receive email.")}</p>
    <CampaignManager
      campaigns={campaigns}
      defaultChannel="EMAIL"
      channels={[{ value: "EMAIL", label: "Email" }, { value: "BOTH", label: "Email + push notification" }]}
      audiences={AUDIENCES.map((value) => ({ value, label: audienceLabels[value] }))}
      emailReady={isMarketingEmailConfigured()}
      pushReady={isPushConfigured()}
    />
  </main>;
}
