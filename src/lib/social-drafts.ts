import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { productSelect } from "@/lib/google-merchant-feed";
import { loadMerchantSettings } from "@/lib/google-merchant-feed";
import { siteUrl } from "@/lib/seo";
import { newSocialLinkCode, platformUtm, socialLinkUrl } from "@/lib/social-links";
import { buildSnapshot, buildSocialContent, checkFreshness, templateValues, type SocialContentResult, type SocialSnapshot } from "@/lib/social-content";
import { checkCaption, renderTemplate, type SocialPlatformKey } from "@/lib/social-templates";

export async function evaluateSocialProduct(prisma: PrismaClient, productId: string): Promise<SocialContentResult | null> {
  const row = await prisma.product.findUnique({ where: { id: productId }, select: productSelect });
  if (!row) return null;
  return buildSocialContent(row, { baseUrl: siteUrl(), settings: await loadMerchantSettings(prisma) });
}

export const socialImageUrl = (productId: string, fingerprint: string) => `${siteUrl()}/api/social/image/${productId}?v=${fingerprint}`;

export type DraftInput = { adminId: string; templateId: string; accountIds: string[]; productId?: string | null; campaignId?: string | null };
export type DraftOutcome = { accountId: string; postId?: string; errors: string[]; warnings: string[] };

// Creates DRAFT posts only. Nothing here publishes, schedules or submits for approval.
export async function createSocialDrafts(prisma: PrismaClient, input: DraftInput): Promise<{ outcomes: DraftOutcome[] } | { error: string; status: number }> {
  const template = await prisma.socialTemplate.findUnique({ where: { id: input.templateId } });
  if (!template || !template.isActive) return { error: "That template is not available.", status: 404 };
  if (template.kind !== "POST" && !input.productId) return { error: "Product and sale templates need a product.", status: 400 };

  let evaluated: SocialContentResult | null = null;
  if (input.productId) {
    evaluated = await evaluateSocialProduct(prisma, input.productId);
    if (!evaluated) return { error: "That product was not found.", status: 404 };
    if (!evaluated.eligible) return { error: `This product cannot be promoted: ${evaluated.reasons[0]}`, status: 409 };
    if (template.kind === "SALE" && evaluated.content.salePrice === null) return { error: "Sale templates need a product with an active sale price.", status: 409 };
  }
  let campaignLink: { utmCampaign: string; affiliateLinkId: string | null } | null = null;
  if (input.campaignId) {
    const campaign = await prisma.socialCampaign.findUnique({ where: { id: input.campaignId }, select: { status: true, utmCampaign: true, affiliateLinkId: true } });
    if (!campaign || !["DRAFT", "ACTIVE"].includes(campaign.status)) return { error: "That campaign is not open for new posts.", status: 409 };
    campaignLink = campaign;
  }
  // An affiliate link is only used when the campaign has one explicitly selected, and it must match what the post promotes.
  let affiliateLinkId: string | null = null;
  if (campaignLink?.affiliateLinkId) {
    const affiliateLink = await prisma.affiliateLink.findUnique({ where: { id: campaignLink.affiliateLinkId }, select: { id: true, productId: true, vendorId: true } });
    if (!affiliateLink) return { error: "The campaign's affiliate link no longer exists.", status: 409 };
    const vendorId = input.productId ? (await prisma.product.findUnique({ where: { id: input.productId }, select: { vendorId: true } }))?.vendorId : null;
    const matches = affiliateLink.productId ? affiliateLink.productId === input.productId : Boolean(vendorId) && affiliateLink.vendorId === vendorId;
    if (!matches) return { error: "The campaign's affiliate link does not match this product.", status: 409 };
    affiliateLinkId = affiliateLink.id;
  }
  const accounts = await prisma.socialAccount.findMany({ where: { id: { in: input.accountIds } } });
  const content = evaluated?.eligible ? evaluated.content : null;
  const outcomes: DraftOutcome[] = [];

  for (const accountId of input.accountIds) {
    const account = accounts.find((candidate) => candidate.id === accountId);
    const errors: string[] = [];
    if (!account || account.status !== "ACTIVE") errors.push("This social account is not healthy.");
    else if (template.platform !== "ANY" && template.platform !== account.platform) errors.push(`This template is only for ${template.platform === "INSTAGRAM" ? "Instagram" : "Facebook"}.`);
    if (account?.platform === "INSTAGRAM" && !content?.hasStoredImage) errors.push("Instagram posts need a product with an uploaded image.");
    if (errors.length || !account) { outcomes.push({ accountId, errors, warnings: [] }); continue; }

    const platform = account.platform as SocialPlatformKey;
    const code = newSocialLinkCode();
    const link = socialLinkUrl(code);
    const rendered = renderTemplate(template, content ? templateValues(content, link) : { link }, platform);
    if (rendered.errors.length) { outcomes.push({ accountId, errors: rendered.errors, warnings: rendered.warnings }); continue; }
    const post = await prisma.socialPost.create({
      data: {
        accountId, productId: content?.productId ?? null, templateId: template.id, campaignId: input.campaignId ?? null, createdById: input.adminId,
        caption: rendered.caption, status: "DRAFT", deduplicationKey: `draft:${randomUUID()}`,
        mediaUrls: content?.hasStoredImage ? [socialImageUrl(content.productId, content.priceFingerprint)] : [],
        snapshot: buildSnapshot(content, link, template) as unknown as Prisma.InputJsonValue,
        link: {
          create: {
            code, productId: content?.productId ?? null, affiliateLinkId,
            ...platformUtm(account.platform), utmCampaign: campaignLink?.utmCampaign ?? "social"
          }
        }
      },
      select: { id: true }
    });
    outcomes.push({ accountId, postId: post.id, errors: [], warnings: rendered.warnings });
  }
  return { outcomes };
}

const draftSelect = {
  id: true, caption: true, status: true, mediaUrls: true, snapshot: true, createdAt: true, productId: true, campaignId: true, lastError: true,
  account: { select: { id: true, name: true, platform: true, status: true, isEnabled: true } },
  template: { select: { id: true, name: true, kind: true } },
  product: { select: { id: true, name: true } }
} satisfies Prisma.SocialPostSelect;

export async function getDraftPreview(prisma: PrismaClient, postId: string) {
  const post = await prisma.socialPost.findUnique({ where: { id: postId }, select: draftSelect });
  if (!post) return null;
  const snapshot = post.snapshot as Partial<SocialSnapshot> | null;
  const current = post.productId ? await evaluateSocialProduct(prisma, post.productId) : null;
  const freshness = checkFreshness(snapshot, post.productId ? current : null);
  return { ...post, freshness, captionProblems: checkCaption(post.caption, post.account.platform as SocialPlatformKey) };
}

export async function listDrafts(prisma: PrismaClient, take = 50) {
  return prisma.socialPost.findMany({ where: { status: { in: ["DRAFT", "CANCELLED"] } }, orderBy: { createdAt: "desc" }, take, select: draftSelect });
}
