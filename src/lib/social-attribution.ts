import { Prisma } from "@prisma/client";
import type { SocialClick } from "@/lib/social-click";

// Records which order items were driven by a social click. Independent of affiliate attribution:
// an order can have both an AffiliateAttribution and a SocialConversion.
export async function recordSocialConversions(transaction: Prisma.TransactionClient, orderId: string, customerId: string, click: SocialClick, now: Date) {
  if (click.clickedAt > now.getTime() || click.expiresAt <= now.getTime()) return 0;
  const event = await transaction.socialLinkClick.findFirst({
    where: { id: click.clickId, linkId: click.linkId, postId: click.postId, isBot: false },
    select: { link: { select: { id: true, postId: true, productId: true, vendorId: true } } }
  });
  if (!event || event.link.postId !== click.postId) return 0;
  const { link } = event;
  if (!link.productId && !link.vendorId) return 0;
  const order = await transaction.order.findUnique({ where: { id: orderId }, select: { userId: true } });
  if (!order || order.userId !== customerId) return 0;
  const items = await transaction.orderItem.findMany({
    where: { orderId, ...(link.productId ? { productId: link.productId } : { vendorId: link.vendorId }) },
    select: { id: true, unitPrice: true, quantity: true }
  });
  const result = await transaction.socialConversion.createMany({
    data: items.map((item) => ({
      postId: link.postId,
      linkId: link.id,
      orderItemId: item.id,
      revenue: new Prisma.Decimal(item.unitPrice).mul(item.quantity)
    })),
    skipDuplicates: true
  });
  return result.count;
}
