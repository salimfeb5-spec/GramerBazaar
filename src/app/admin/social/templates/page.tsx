import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { SocialTemplates } from "@/components/SocialTemplates";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function SocialTemplatesPage() {
  await requireAdmin();
  const templates = await prisma.socialTemplate.findMany({ orderBy: [{ kind: "asc" }, { name: "asc" }] });
  return <main className="subpage">
    <h1>Social templates</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/social">Social media</Link> · <Link href="/admin/social/drafts">Drafts</Link></p>
    <SocialTemplates templates={templates.map(({ createdAt: _createdAt, updatedAt: _updatedAt, ...template }) => template)} />
  </main>;
}
