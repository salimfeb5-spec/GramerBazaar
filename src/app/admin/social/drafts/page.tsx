import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { SocialDrafts, type DraftView } from "@/components/SocialDrafts";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getDraftPreview, listDrafts } from "@/lib/social-drafts";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function SocialDraftsPage() {
  const t = await getT();
  await requireAdmin();
  const [templates, accounts, drafts] = await Promise.all([
    prisma.socialTemplate.findMany({ where: { isActive: true }, orderBy: [{ kind: "asc" }, { name: "asc" }], select: { id: true, name: true, kind: true, platform: true } }),
    prisma.socialAccount.findMany({ where: { status: "ACTIVE" }, orderBy: [{ platform: "asc" }, { name: "asc" }], select: { id: true, name: true, platform: true } }),
    listDrafts(prisma)
  ]);
  const previews = (await Promise.all(drafts.map((draft) => getDraftPreview(prisma, draft.id)))).filter((draft) => draft !== null);
  const views: DraftView[] = previews.map((draft) => ({
    id: draft.id, caption: draft.caption, status: draft.status, mediaUrls: draft.mediaUrls, createdAt: draft.createdAt.toISOString(), lastError: draft.lastError,
    account: { name: draft.account.name, platform: draft.account.platform },
    template: draft.template ? { name: draft.template.name } : null, product: draft.product ? { name: draft.product.name } : null,
    freshness: draft.freshness, captionProblems: draft.captionProblems
  }));
  return <main className="subpage">
    <h1>{t("Social drafts")}</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/social">{t("Social media")}</Link> · <Link href="/admin/social/templates">{t("Templates")}</Link></p>
    <SocialDrafts templates={templates} accounts={accounts} drafts={views} />
  </main>;
}
