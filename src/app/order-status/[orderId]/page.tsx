import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { TrackingPanel } from "@/components/TrackingPanel";
import { paymentMethodLabel, paymentStatusLabel } from "@/lib/payment-methods";
import { verifyGuestOrderToken } from "@/lib/guest-checkout";
import { GuestAccountInvite } from "@/components/GuestAccountInvite";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/** Guest order page, opened from the signed link in every order email (no sign-in needed). */
export default async function GuestOrderStatusPage({ params, searchParams }: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ t?: string; placed?: string; payment?: string }>;
}) {
  const { orderId } = await params;
  const { t: token, placed, payment } = await searchParams;
  const t = await getT();
  if (!verifyGuestOrderToken(orderId, token)) notFound();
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
      <strong>{t("Thank you! Your order")}{" "}{order.orderNumber}{" "}{t("was placed.")}</strong>{" "}
      {paid ? t("Payment received.") : payment === "pending" ? t("Your payment is being confirmed — this page updates automatically once it is.") : order.paymentMethod === "CASH_ON_DELIVERY" ? t("Pay the courier on delivery.") : t("We are confirming your payment; refresh this page in a moment.")}{" "}{t("A confirmation email is on its way. Bookmark this page or use the link in your email to track the order.")}</div>}
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Guest order")}</span>
    <h1>{order.orderNumber}</h1>
    <p>{t("Placed")}{" "}{t.date(order.createdAt, { year: "numeric", month: "numeric", day: "numeric" })}{" "}{t("· Status:")}{" "}<strong>{t.status(order.status, order.status.replaceAll("_", " "))}</strong></p>
    <p>{t("Payment:")}{" "}<strong>{paymentStatusLabel(order)}</strong>{" "}{t("· Method:")}{" "}{paymentMethodLabel(order.paymentMethod)}</p>
    <TrackingPanel shipments={order.shipments} />
    {!order.shipments.some((shipment) => shipment.trackingNumber) && <div className="notice">{t("Tracking will appear here once the seller ships your order. We'll also email you.")}</div>}
    <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>{t("Items")}</h2>
      {order.items.map((item) => <p key={item.id}>{t.num(item.quantity)} × {item.productName} — {t.money(Number(item.unitPrice) * item.quantity)}</p>)}
      <p>{t("Products")}{" "}{t.money(Number(order.subtotal))}{" "}{t("· Shipping")}{" "}{t.money(Number(order.shipping))}{" "}{t("· Tax")}{" "}{t.money(Number(order.tax))}{Number(order.discount) > 0 ? <>{" "}{t("· Discount")}{" "}−{t.money(Number(order.discount))}{order.couponCode ? ` (${order.couponCode})` : ""}</> : null}</p>
      <p><strong>{t("Total")}{" "}{t.money(Number(order.total))}</strong></p>
    </section>
    <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>{t("Shipping address")}</h2>
      <p>{order.recipientName}</p>
      {address.map((line) => <p key={line}>{line}</p>)}
    </section>
    <section className="portal-card" style={{ marginTop: 14 }}>
      <h2>{t("Need help, a return or a replacement?")}</h2>
      <p>{t("Contact")}{" "}<Link href="/support">{t("customer support")}</Link>{" "}{t("with order number")}{" "}<strong>{order.orderNumber}</strong>{t(". Refund and return updates are emailed to you.")}</p>
      {order.user.isGuest
        ? <GuestAccountInvite orderId={order.id} token={token ?? ""} />
        : <p>{t("This order is saved in your account.")}{" "}<Link href={`/login?callbackUrl=/orders/${order.id}`}>{t("Sign in")}</Link>{" "}{t("to manage it, request returns and see all your orders.")}</p>}
    </section>
  </main>;
}
