import { Prisma } from "@prisma/client";
import type { AffiliateClick } from "@/lib/affiliate-click";

export async function attributeAffiliateOrder(
  transaction: Prisma.TransactionClient,
  orderId: string,
  customerId: string,
  click: AffiliateClick,
  now: Date
) {
  if (click.clickedAt > now.getTime() || click.expiresAt <= now.getTime() || click.affiliateId === customerId) return 0;
  if (click.clickId) {
    const event = await transaction.affiliateClickEvent.findFirst({
      where: {
        id: click.clickId,
        affiliateId: click.affiliateId,
        linkId: click.linkId,
        clickedAt: new Date(click.clickedAt),
        expiresAt: new Date(click.expiresAt)
      },
      select: { id: true }
    });
    if (!event) return 0;
  }
  const link = await transaction.affiliateLink.findFirst({
    where: { id: click.linkId, userId: click.affiliateId, user: { role: "AFFILIATE", isActive: true } },
    select: { id: true, productId: true, vendorId: true }
  });
  if (!link) return 0;
  const items = await transaction.orderItem.findMany({
    where: {
      orderId,
      vendorId: { not: null },
      ...(link.productId ? { productId: link.productId } : { vendorId: link.vendorId }),
      vendor: { isApproved: true, affiliateProgramEnabled: true, userId: { not: click.affiliateId } }
    },
    select: { id: true, vendor: { select: { affiliateCommissionPercent: true } } }
  });
  const result = await transaction.affiliateAttribution.createMany({
    data: items.flatMap((item) => item.vendor ? [{
      orderItemId: item.id,
      affiliateId: click.affiliateId,
      linkId: link.id,
      clickId: click.clickId ?? null,
      clickedAt: new Date(click.clickedAt),
      expiresAt: new Date(click.expiresAt),
      commissionPercent: item.vendor.affiliateCommissionPercent
    }] : []),
    skipDuplicates: true
  });
  return result.count;
}
