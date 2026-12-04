import { requireAdmin } from "@/lib/portal-access";
import { CjSettingsPanel } from "@/components/CjSettingsPanel";
import { CjAdminNav } from "@/components/CjAdminNav";
import { getCjOverview } from "@/lib/cj/service";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function CjSettingsPage() {
  const t = await getT();
  await requireAdmin();
  let overview: Awaited<ReturnType<typeof getCjOverview>>;
  try {
    overview = await getCjOverview();
  } catch {
    return <main className="subpage"><h1>{t("CJ Dropshipping settings")}</h1><p className="form-error" role="alert">{t("The CJ database tables are not available on this environment yet (migration 20261129000000_cj_dropshipping has not been applied).")}</p></main>;
  }
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · CJ Dropshipping")}</span>
    <h1>{t("CJ settings")}</h1>
    <p className="subpage-lead">{t("Connect your CJ account, test the connection and set the pricing rule. CJ is a hidden backend fulfillment provider: customers never see CJ.")}</p>
    <CjAdminNav current="/admin/cj/settings" />
    <CjSettingsPanel
      status={overview.status}
      hasApiKey={overview.hasApiKey}
      apiKeyLast4={overview.apiKeyLast4}
      encryptionConfigured={overview.encryptionConfigured}
      disabledByEnv={overview.disabledByEnv}
      enabled={overview.enabled}
      markupPercent={overview.markupPercent}
      usdToBdtRate={overview.usdToBdtRate}
      processingDaysMin={overview.processingDaysMin}
      processingDaysMax={overview.processingDaysMax}
    />
  </main>;
}
