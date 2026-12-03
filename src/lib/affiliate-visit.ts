import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { affiliateClickCookie, parseAffiliateWindowDays, signAffiliateClick } from "@/lib/affiliate-click";

// Shared by /r/[code] and /m/[code] so affiliate-linked social clicks behave exactly like affiliate links.
export const affiliateLinkSelect = {
  id: true,
  userId: true,
  user: { select: { isActive: true, role: true } },
  product: { select: { slug: true, isActive: true, isApproved: true, status: true, vendor: { select: { isApproved: true, affiliateProgramEnabled: true } } } },
  vendor: { select: { slug: true, isApproved: true, affiliateProgramEnabled: true } }
} satisfies Prisma.AffiliateLinkSelect;

export type AffiliateLinkRecord = Prisma.AffiliateLinkGetPayload<{ select: typeof affiliateLinkSelect }>;

export const affiliateLinkUsable = (link: AffiliateLinkRecord) => link.user.isActive && link.user.role === "AFFILIATE";

export function affiliateLinkParticipates(link: AffiliateLinkRecord) {
  return link.product
    ? Boolean(link.product.vendor?.isApproved && link.product.vendor.affiliateProgramEnabled)
    : Boolean(link.vendor?.isApproved && link.vendor.affiliateProgramEnabled);
}

export type AffiliateClickIssue = {
  event: { id: string; affiliateId: string; linkId: string; clickedAt: Date; expiresAt: Date };
  cookie: { name: string; value: string; options: { httpOnly: true; secure: boolean; sameSite: "lax"; path: "/"; maxAge: number } };
};

export function issueAffiliateClick(link: { id: string; userId: string }, secret: string, windowDays: number, now = Date.now()): AffiliateClickIssue {
  const seconds = windowDays * 86400;
  const clickId = randomUUID();
  const expiresAt = now + seconds * 1000;
  return {
    event: { id: clickId, affiliateId: link.userId, linkId: link.id, clickedAt: new Date(now), expiresAt: new Date(expiresAt) },
    cookie: {
      name: affiliateClickCookie,
      value: signAffiliateClick({ affiliateId: link.userId, linkId: link.id, clickId, clickedAt: now, expiresAt }, secret),
      options: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: seconds }
    }
  };
}

export async function loadAffiliateWindowDays(prisma: Pick<PrismaClient, "siteSetting">) {
  const setting = await prisma.siteSetting.findUnique({ where: { key: "affiliate_attribution_window_days" }, select: { value: true } });
  return parseAffiliateWindowDays(setting?.value ?? null);
}
