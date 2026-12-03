import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { TrackingPanel } from "@/components/TrackingPanel";
import { paymentMethodLabel, paymentStatusLabel } from "@/lib/payment-methods";
import { verifyGuestOrderToken } from "@/lib/guest-checkout";
import { GuestAccountInvite } from "@/components/GuestAccountInvite";

export const dynamic = "force-dynamic";

/** Guest order page, opened from the signed link in every order email (no sign-in needed). */
export default async function GuestOrderStatusPage({ params, searchParams }: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ t?: string; placed?: string; payment?: string }>;
}) {
  const { orderId } = await params;
  const { t, placed, payment } = await searchParams;
  if (!verifyGuestOrderToken(orderId, t)) notFound();
  const order = await prisma.order.findFirst({
    where: { id: orderId, guestCheckout: true },
    include: {
      user: { select: { isGuest: true } },
      items: { select: { id: true, productName: true, quantity: true, unitPrice: true } },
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
  const paid = order.paymentStatus === "PAID";
  return <main className="subpage">
    {placed === "1" && <div className="notice" role="status">
      <strong>Thank you! Your order {order.orderNumber} was placed.</strong>{" "}
      {paid ? "Payment received." : payment === "pending" ? "Your payment is being confirmed — this page updates automatically once it is." : order.paymentMethod === "CASH_ON_DELIVERY" ? "Pay the courier on delivery." : "We are confirming your payment; refresh this page in a moment."}{" "}
      A confirmation email is on its way. Bookmark this page or use the link in your email to track the order.
    </div>}
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Guest order</span>
    <h1>{order.orderNumber}</h1>
    <p>Placed {order.createdAt.toLocaleDateString()} · Status: <strong>{order.status.replaceAll("_", " ")}</strong></p>
    <p>Payment: <strong>{paymentStatusLabel(order)}</strong> · Method: {paymentMethodLabel(order.paymentMethod)}</p>
    <TrackingPanel shipments={order.shipments} />
    {!order.shipments.some((shipment) => shipment.trackingNumber) && <div className="notice">Tracking will appear here once the seller ships your order. We&apos;ll also email you.</div>}
    <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>Items</h2>
      {order.items.map((item) => <p key={item.id}>{item.quantity} × {item.productName} — {formatCurrency(Number(item.unitPrice) * item.quantity)}</p>)}
      <p>Products {formatCurrency(Number(order.subtotal))} · Shipping {formatCurrency(Number(order.shipping))} · Tax {formatCurrency(Number(order.tax))}</p>
      <p><strong>Total {formatCurrency(Number(order.total))}</strong></p>
    </section>
    <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>Shipping address</h2>
      <p>{order.recipientName}</p>
      {address.map((line) => <p key={line}>{line}</p>)}
    </section>
    <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>Need help, a return or a replacement?</h2>
      <p>Contact <Link href="/support">customer support</Link> with order number <strong>{order.orderNumber}</strong>. Refund and return updates are emailed to you.</p>
      {order.user.isGuest
        ? <GuestAccountInvite orderId={order.id} token={t ?? ""} />
        : <p>This order is saved in your account. <Link href={`/login?callbackUrl=/orders/${order.id}`}>Sign in</Link> to manage it, request returns and see all your orders.</p>}
    </section>
  </main>;
}
