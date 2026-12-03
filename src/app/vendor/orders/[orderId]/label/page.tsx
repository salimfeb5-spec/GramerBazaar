import Link from "next/link";
import { ShippingLabelPreview } from "@/components/ShippingLabelPreview";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getT } from "@/lib/i18n/server";

export default async function VendorShippingLabelPage({ params }: { params: Promise<{ orderId: string }> }) {
  const t = await getT();
  const { vendor } = await requireVendor();
  const { orderId } = await params;
  const order = await prisma.order.findFirst({
    where: { id: orderId, items: { some: { vendorId: vendor.id } } },
    select: {
      orderNumber: true,
      recipientName: true,
      addressLine: true,
      addressLine2: true,
      city: true,
      state: true,
      district: true,
      postalCode: true,
      country: true,
      items: {
        where: { vendorId: vendor.id },
        orderBy: { productName: "asc" },
        select: { product: { select: { sku: true } } }
      }
    }
  });
  if (!order) return <main className="subpage"><h1>{t("Order not found")}</h1><p>{t("This order is not part of your shop.")}</p><Link href="/vendor/orders">{t("Back to orders")}</Link></main>;
  return <ShippingLabelPreview label={{
    orderNumber: order.orderNumber,
    vendorName: vendor.name,
    vendorAddress: {
      line1: vendor.addressLine,
      line2: vendor.addressLine2,
      city: vendor.city,
      state: vendor.state,
      district: vendor.district,
      postalCode: vendor.postalCode,
      country: vendor.country
    },
    recipientName: order.recipientName,
    recipientAddress: {
      line1: order.addressLine,
      line2: order.addressLine2,
      city: order.city,
      state: order.state,
      district: order.district,
      postalCode: order.postalCode,
      country: order.country
    },
    skus: [...new Set(order.items.flatMap((item) => item.product.sku ? [item.product.sku] : []))]
  }} />;
}
