import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { TrackingPanel } from "@/components/TrackingPanel";
import { paymentMethodLabel, paymentStatusLabel } from "@/lib/payment-methods";

export default async function CustomerOrderDetailPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const session = await auth();
  if (!session?.user?.id) return <main className="subpage"><div className="empty-state">Sign in to see this order.<p><Link className="button-primary" href={`/login?callbackUrl=/orders/${orderId}`}>Sign in</Link></p></div></main>;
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
    <p><Link href="/orders">← All orders</Link></p>
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Order details</span>
    <h1>{order.orderNumber}</h1>
    <p>Placed {order.createdAt.toLocaleDateString()} · Status: <strong>{order.status.replaceAll("_", " ")}</strong></p>
    <p>Payment: <strong>{paymentStatusLabel(order)}</strong> · Method: {paymentMethodLabel(order.paymentMethod)}</p>
    <TrackingPanel shipments={order.shipments} />
    {!order.shipments.some((shipment) => shipment.trackingNumber) && <div className="notice">Tracking will appear here once the seller ships your order.</div>}
    <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>Items</h2>
      {order.items.map((item) => <p key={item.id}>{item.quantity} × {item.productName}{item.product.sku ? ` (SKU: ${item.product.sku})` : ""} — {formatCurrency(Number(item.unitPrice) * item.quantity)}</p>)}
      <p>Products {formatCurrency(Number(order.subtotal))} · Shipping {formatCurrency(Number(order.shipping))} · Tax {formatCurrency(Number(order.tax))} · Discount {formatCurrency(Number(order.discount))}</p>
      <p><strong>Total {formatCurrency(Number(order.total))}</strong></p>
    </section>
    <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>Shipping address</h2>
      <p>{order.recipientName}</p>
      {address.map((line) => <p key={line}>{line}</p>)}
    </section>
    {order.billingAddress && <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>Billing address</h2>
      <p>{order.billingAddress.name}</p>
      <p>{[order.billingAddress.addressLine, order.billingAddress.addressLine2, order.billingAddress.city, order.billingAddress.district, order.billingAddress.state, order.billingAddress.postalCode, order.billingAddress.country].filter(Boolean).join(", ")}</p>
    </section>}
  </main>;
}
