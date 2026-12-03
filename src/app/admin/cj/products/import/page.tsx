import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { CjAdminNav } from "@/components/CjAdminNav";
import { CjImportBrowser } from "@/components/CjImportBrowser";
import { cjProductToolsBlocked } from "@/lib/cj/service";

export const dynamic = "force-dynamic";

export default async function CjImportPage() {
  await requireAdmin();
  const [blocked, categories] = await Promise.all([cjProductToolsBlocked().catch(() => "CJ tables are not available on this environment."), prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } })]);
  return <main className="subpage" style={{ maxWidth: "min(1600px, 100%)" }}>
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Admin · CJ Integration</span>
    <h1>Find &amp; import CJ products</h1>
    <p className="subpage-lead">Admin-only. Imported products belong to GramerBazaar Official Store; images are re-hosted on GramerBazaar and descriptions are cleaned of supplier references.</p>
    <CjAdminNav current="/admin/cj/products/import" />
    {blocked ? <p className="form-error" role="alert">{blocked}</p> : <CjImportBrowser categories={categories} />}
  </main>;
}
