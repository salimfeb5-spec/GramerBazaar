import { NextResponse } from "next/server";
import { rateLimitRequest } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { getAuthSecret } from "@/lib/auth-secret";
import { affiliateLinkParticipates, affiliateLinkSelect, affiliateLinkUsable, issueAffiliateClick, loadAffiliateWindowDays } from "@/lib/affiliate-visit";

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return NextResponse.json({ error: "Link not found." }, { status: 404 });
  const blocked = await rateLimitRequest(request, { key: "affiliate-link-visit", limit: 120, windowMs: 60 * 1000 });
  if (blocked) return blocked;
  try {
    const link = await prisma.affiliateLink.findUnique({
      where: { code },
      select: affiliateLinkSelect
    });
    if (!link || !affiliateLinkUsable(link)) {
      return NextResponse.json({ error: "Link not found." }, { status: 404 });
    }
    const path = link.product?.isActive && link.product.isApproved && link.product.status === "ACTIVE"
      ? `/products/${encodeURIComponent(link.product.slug)}`
      : link.vendor?.isApproved ? `/vendors/${encodeURIComponent(link.vendor.slug)}` : null;
    if (!path) return NextResponse.json({ error: "The linked product or shop is no longer available." }, { status: 404 });
    const participating = affiliateLinkParticipates(link);
    const response = NextResponse.redirect(new URL(path, request.url), { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    let event: { id: string; affiliateId: string; linkId: string; clickedAt: Date; expiresAt: Date } | undefined;
    if (participating) {
      const secret = getAuthSecret();
      if (!secret) throw new Error("AUTH_SECRET must be configured for affiliate click attribution.");
      const issued = issueAffiliateClick(link, secret, await loadAffiliateWindowDays(prisma));
      event = issued.event;
      response.cookies.set(issued.cookie.name, issued.cookie.value, issued.cookie.options);
    }
    await prisma.$transaction(async (transaction) => {
      await transaction.affiliateLink.update({ where: { id: link.id }, data: { clicks: { increment: 1 } } });
      if (event) await transaction.affiliateClickEvent.create({ data: event });
    });
    return response;
  } catch (error) {
    console.error("Affiliate link visit failed.", error);
    return NextResponse.json({ error: "Could not open this affiliate link." }, { status: 500 });
  }
}
