import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { SocialTemplates } from "@/components/SocialTemplates";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function SocialTemplatesPage() {
  const t = await getT();
  await requireAdmin();
  const templates = await prisma.socialTemplate.findMany({ orderBy: [{ kind: "asc" }, { name: "asc" }] });
  return <main className="subpage">
    <h1>{t("Social templates")}</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/social">{t("Social media")}</Link> · <Link href="/admin/social/drafts">{t("Drafts")}</Link></p>
    <SocialTemplates templates={templates.map(({ createdAt: _createdAt, updatedAt: _updatedAt, ...template }) => template)} />
  </main>;
}
