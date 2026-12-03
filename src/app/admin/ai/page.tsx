import { AdminAISettings } from "@/components/AdminAISettings";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { getAIProviderConfiguration } from "@/lib/ai-provider";
import { getT } from "@/lib/i18n/server";

export default async function AdminAIPage() {
  const t = await getT();
  await requireAdmin();
  const settings = await getAIProviderConfiguration();
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("AI shopping assistant")}</h1>
    <PortalNavigation type="admin" />
    <p className="subpage-lead">{t("Choose a server-configured AI provider. Customers never see credential or provider configuration errors.")}</p>
    <AdminAISettings initialSettings={settings} />
    <h2 style={{ marginTop: 32 }}>{t("Supported features")}</h2>
    <ul className="subpage-lead">
      <li>{t("Natural-language catalog searches with product and price matching")}</li>
      <li>{t("Product recommendations and similar-product discovery")}</li>
      <li>{t("Product comparisons, including fair catalog-only comparisons")}</li>
      <li>{t("Gift suggestions and category suggestions")}</li>
      <li>{t("AI-powered search autocomplete while using Bazaar AI")}</li>
    </ul>
  </main>;
}
