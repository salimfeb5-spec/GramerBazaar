import { AdminAISettings } from "@/components/AdminAISettings";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { getAIProviderConfiguration } from "@/lib/ai-provider";

export default async function AdminAIPage() {
  await requireAdmin();
  const settings = await getAIProviderConfiguration();
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace operations</span>
    <h1>AI shopping assistant</h1>
    <PortalNavigation type="admin" />
    <p className="subpage-lead">Choose a server-configured AI provider. Customers never see credential or provider configuration errors.</p>
    <AdminAISettings initialSettings={settings} />
    <h2 style={{ marginTop: 32 }}>Supported features</h2>
    <ul className="subpage-lead">
      <li>Natural-language catalog searches with product and price matching</li>
      <li>Product recommendations and similar-product discovery</li>
      <li>Product comparisons, including fair catalog-only comparisons</li>
      <li>Gift suggestions and category suggestions</li>
      <li>AI-powered search autocomplete while using Bazaar AI</li>
    </ul>
  </main>;
}
