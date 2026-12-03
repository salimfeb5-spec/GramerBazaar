import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { TrackingPanel } from "@/components/TrackingPanel";
import { paymentMethodLabel, paymentStatusLabel } from "@/lib/payment-methods";
import { getT } from "@/lib/i18n/server";

export default async function CustomerOrderDetailPage({ params }: { params: Promise<{ orderId: string }> }) {
  const t = await getT();
  const { orderId } = await params;
  const session = await auth();
  if (!session?.user?.id) return <main className="subpage"><div className="empty-state">{t("Sign in to see this order.")}<p><Link className="button-primary" href={`/login?callbackUrl=/orders/${orderId}`}>{t("Sign in")}</Link></p></div></main>;
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId: session.user.id },
    include: {
      items: { include: { product: { select: { sku: true } } } },
      billingAddress: true,
      shipments: {
        select: {
          id: true, carrier: true, trackingNumber: true, trackingUrl: true, status: true, deliveredAt: true,
          estimatedDeliveryAt: true, courierName: true, shippingNotes: true, easypostSyncStatus: true,
          trackingEvents: { orderBy: { checkpointAt: "desc" }, take: 30 },
          vendor: { select: { name: true } }
        }
      }
    }
  });
  if (!order) notFound();
  const address = [order.addressLine, order.addressLine2, [order.city, order.district, order.state, order.postalCode].filter(Boolean).join(", "), order.country].filter(Boolean);
  return <main className="subpage">
    <p><Link href="/orders">{t("← All orders")}</Link></p>
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Order details")}</span>
    <h1>{order.orderNumber}</h1>
    <p>{t("Placed")}{" "}{t.date(order.createdAt, { year: "numeric", month: "numeric", day: "numeric" })}{" "}{t("· Status:")}{" "}<strong>{t.status(order.status, order.status.replaceAll("_", " "))}</strong></p>
    <p>{t("Payment:")}{" "}<strong>{paymentStatusLabel(order)}</strong>{" "}{t("· Method:")}{" "}{paymentMethodLabel(order.paymentMethod)}</p>
    <TrackingPanel shipments={order.shipments} />
    {!order.shipments.some((shipment) => shipment.trackingNumber) && <div className="notice">{t("Tracking will appear here once the seller ships your order.")}</div>}
    <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>{t("Items")}</h2>
      {order.items.map((item) => <p key={item.id}>{t.num(item.quantity)} × {item.productName}{item.product.sku ? ` (SKU: ${item.product.sku})` : ""} — {t.money(Number(item.unitPrice) * item.quantity)}</p>)}
      <p>{t("Products")}{" "}{t.money(Number(order.subtotal))}{" "}{t("· Shipping")}{" "}{t.money(Number(order.shipping))}{" "}{t("· Tax")}{" "}{t.money(Number(order.tax))}{" "}{t("· Discount")}{" "}{t.money(Number(order.discount))}</p>
      <p><strong>{t("Total")}{" "}{t.money(Number(order.total))}</strong></p>
    </section>
    <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>{t("Shipping address")}</h2>
      <p>{order.recipientName}</p>
      {address.map((line) => <p key={line}>{line}</p>)}
    </section>
    {order.billingAddress && <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>{t("Billing address")}</h2>
      <p>{order.billingAddress.name}</p>
      <p>{[order.billingAddress.addressLine, order.billingAddress.addressLine2, order.billingAddress.city, order.billingAddress.district, order.billingAddress.state, order.billingAddress.postalCode, order.billingAddress.country].filter(Boolean).join(", ")}</p>
    </section>}
  </main>;
}
