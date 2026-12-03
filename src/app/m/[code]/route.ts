import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { rateLimitRequest } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { getAuthSecret } from "@/lib/auth-secret";
import { affiliateLinkParticipates, affiliateLinkSelect, affiliateLinkUsable, issueAffiliateClick, loadAffiliateWindowDays } from "@/lib/affiliate-visit";
import { signSocialClick, socialClickCookie } from "@/lib/social-click";
import { isBotUserAgent, socialLinkCodePattern, trackedPath, visitorHash } from "@/lib/social-links";

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!socialLinkCodePattern.test(code)) return NextResponse.json({ error: "Link not found." }, { status: 404 });
  const blocked = await rateLimitRequest(request, { key: "social-link-visit", limit: 300, windowMs: 60 * 1000 });
  if (blocked) return blocked;
  try {
    const link = await prisma.socialLink.findUnique({
      where: { code },
      select: {
        id: true, postId: true, utmSource: true, utmMedium: true, utmCampaign: true, productId: true, vendorId: true,
        post: { select: { status: true, account: { select: { platform: true } } } },
        product: { select: { slug: true, isActive: true, isApproved: true, status: true } },
        vendor: { select: { slug: true, isApproved: true } },
        affiliateLink: { select: affiliateLinkSelect }
      }
    });
    if (!link || link.post.status === "CANCELLED") return NextResponse.json({ error: "Link not found." }, { status: 404 });

    let path = "/";
    let available = true;
    if (link.productId) {
      available = Boolean(link.product?.isActive && link.product.isApproved && link.product.status === "ACTIVE");
      if (available && link.product) path = `/products/${encodeURIComponent(link.product.slug)}`;
    } else if (link.vendorId) {
      available = Boolean(link.vendor?.isApproved);
      if (available && link.vendor) path = `/vendors/${encodeURIComponent(link.vendor.slug)}`;
    }
    const destination = available ? trackedPath(path, link) : "/";
    const response = NextResponse.redirect(new URL(destination, request.url), { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

    const userAgent = request.headers.get("user-agent");
    const bot = isBotUserAgent(userAgent);
    const secret = getAuthSecret() ?? "";
    if (!bot && !secret) throw new Error("AUTH_SECRET must be configured for social click attribution.");
    const referrer = request.headers.get("referer")?.slice(0, 300) || null;
    const address = request.headers.get("x-real-ip")?.trim() || request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || null;
    const clickId = randomUUID();
    const clickedAt = Date.now();

    let affiliateEvent: ReturnType<typeof issueAffiliateClick>["event"] | undefined;
    if (!bot && available) {
      const windowDays = await loadAffiliateWindowDays(prisma);
      const seconds = windowDays * 86400;
      response.cookies.set(socialClickCookie, signSocialClick({ linkId: link.id, postId: link.postId, clickId, clickedAt, expiresAt: clickedAt + seconds * 1000 }, secret), {
        httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: seconds
      });
      // Same rules as /r/[code]. House links have no affiliate link, so they never set or clear the affiliate cookie.
      if (link.affiliateLink && affiliateLinkUsable(link.affiliateLink) && affiliateLinkParticipates(link.affiliateLink)) {
        const issued = issueAffiliateClick(link.affiliateLink, secret, windowDays, clickedAt);
        affiliateEvent = issued.event;
        response.cookies.set(issued.cookie.name, issued.cookie.value, issued.cookie.options);
      }
    }

    await prisma.$transaction(async (transaction) => {
      await transaction.socialLinkClick.create({
        data: {
          id: clickId, linkId: link.id, postId: link.postId, platform: link.post.account.platform, clickedAt: new Date(clickedAt), isBot: bot,
          visitorHash: bot ? null : visitorHash(secret, address, userAgent, new Date(clickedAt)), referrer
        }
      });
      if (bot) return;
      await transaction.socialLink.update({ where: { id: link.id }, data: { clicks: { increment: 1 } } });
      if (affiliateEvent) {
        await transaction.affiliateLink.update({ where: { id: affiliateEvent.linkId }, data: { clicks: { increment: 1 } } });
        await transaction.affiliateClickEvent.create({ data: affiliateEvent });
      }
    });
    return response;
  } catch (error) {
    console.error("Social link visit failed.", error);
    return NextResponse.json({ error: "Could not open this link." }, { status: 500 });
  }
}
