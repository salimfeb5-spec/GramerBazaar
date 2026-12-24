import { dimensionSummary } from "@/lib/product-dimensions";
import Link from "next/link";
import { paymentMethodLabel, paymentStatusLabel } from "@/lib/payment-methods";
import { PortalNavigation } from "@/components/PortalNavigation";
import { OrderNotificationReader } from "@/components/OrderNotificationReader";
import { VendorShipmentForm } from "@/components/VendorShipmentForm";
import { getCarrierLabel, resolveTrackingUrl } from "@/lib/carriers";
import { formatCurrency } from "@/lib/currency";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { getT } from "@/lib/i18n/server";

export default async function VendorOrderDetailsPage({ params }: { params: Promise<{ orderId: string }> }) {
  const t = await getT();
  const { vendor } = await requireVendor();
  const { orderId } = await params;
  const order = await prisma.order.findFirst({
    where: { id: orderId, items: { some: { vendorId: vendor.id } } },
    select: {
      id: true,
      orderNumber: true,
      createdAt: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      paymentProvider: true,
      updatedAt: true,
      recipientName: true,
      user: { select: { name: true } },
      addressLine: true,
      addressLine2: true,
      city: true,
      state: true,
      district: true,
      postalCode: true,
      country: true,
      orderNotes: true,
      currency: true,
      items: {
        where: { vendorId: vendor.id },
        orderBy: { productName: "asc" },
        select: {
          id: true,
          productName: true,
          product: { select: { sku: true, itemLength: true, itemWidth: true, itemHeight: true, shippingLength: true, shippingWidth: true, shippingHeight: true, shippingWeight: true, lengthUnit: true, weightUnit: true } },
          unitPrice: true,
          quantity: true,
          productVariant: { select: { size: true, color: true } }
        }
      },
      shipments: {
        where: { vendorId: vendor.id },
        select: {
          status: true, carrier: true, trackingNumber: true, trackingUrl: true, shippedAt: true, deliveredAt: true,
          easypostTrackerId: true, easypostSyncStatus: true, estimatedDeliveryAt: true, courierName: true, shippingNotes: true
        }
      },
      returnWindowEndsAt: true,
      payouts: { where: { vendorId: vendor.id }, select: { status: true } }
    }
  });
  if (!order) return <main className="subpage"><h1>{t("Order not found")}</h1><p>{t("This order is not part of your shop.")}</p><Link href="/vendor/orders">{t("Back to orders")}</Link></main>;
  const shipment = order.shipments[0];
  const trackingLink = shipment ? resolveTrackingUrl(shipment) : null;
  const canShip = ["PAID", "CONFIRMED", "PROCESSING", "SHIPPED"].includes(order.status) || (order.status === "PENDING" && order.paymentMethod === "CASH_ON_DELIVERY");
  const closedShipment = shipment?.status === "DELIVERED" || shipment?.status === "CANCELLED";
  const timeline = [
    { label: "Order placed", at: order.createdAt },
    ...(order.paymentStatus === "PAID" ? [{ label: "Payment received", at: null }] : []),
    ...(shipment?.shippedAt ? [{ label: `Shipped via ${getCarrierLabel(shipment.carrier)}`, at: shipment.shippedAt }] : []),
    ...(shipment?.deliveredAt ? [{ label: "Delivered", at: shipment.deliveredAt }] : []),
    ...(["CANCELLED", "REFUNDED"].includes(order.status) ? [{ label: order.status === "CANCELLED" ? "Cancelled" : "Refunded", at: order.updatedAt }] : [])
  ];
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio · Order details")}</span>
    <h1>{order.orderNumber}</h1>
    <PortalNavigation type="vendor" />
    <div className="vendor-order-detail-actions">
      <Link className="button-primary" href={`/vendor/orders/${order.id}/label`}>{t("Print shipping label")}</Link>
      <Link className="button-outline" href={`/vendor/orders/${order.id}/packing-slip`}>{t("Print order sheet / Download PDF")}</Link>
      <Link className="button-outline" href="/vendor/orders">{t("Back to orders")}</Link>
    </div>
    <div className="vendor-order-detail-grid">
      <section className="portal-card">
        <h2>{t("Customer & shipping address")}</h2>
        <p>{t("Customer:")}{" "}<strong>{order.user.name ?? order.recipientName}</strong></p>
        <p>{t("Ship to:")}</p>
        <p><strong>{order.recipientName}</strong></p>
        <p>{order.addressLine}{order.addressLine2 ? `, ${order.addressLine2}` : ""}</p>
        <p>{[order.city, order.district, order.state, order.postalCode].filter(Boolean).join(", ")}</p>
        <p>{order.country}</p>
      </section>
      <section className="portal-card">
        <h2>{t("Order status")}</h2>
        <p>{t("Order ID:")}{" "}{order.id}</p>
        <p>{t("Order date:")}{" "}{t.date(order.createdAt, { timeZone: MARKET_TIMEZONE })}</p>
        <p>{t("Payment:")}{" "}{paymentStatusLabel(order)}{" "}{t("· Method:")}{" "}{paymentMethodLabel(order.paymentMethod)}</p>
        <p>{t("Shipping:")}{" "}<strong className="order-shipment-badge">{(shipment?.status ?? order.status).replaceAll("_", " ")}</strong></p>
        {shipment?.trackingNumber && <p>{t("Tracking:")}{" "}{getCarrierLabel(shipment.carrier)} · {t.status(shipment.status, shipment.status.replaceAll("_", " "))} {trackingLink ? <a href={trackingLink} target="_blank" rel="noopener noreferrer">{shipment.trackingNumber} ↗</a> : shipment.trackingNumber}</p>}
        {shipment?.estimatedDeliveryAt && <p>{t("Estimated delivery:")}{" "}{t.date(shipment.estimatedDeliveryAt, { year: "numeric", month: "numeric", day: "numeric" })}</p>}
        {shipment?.deliveredAt && <p>{t("Courier delivery date:")}{" "}{t.date(shipment.deliveredAt, { dateStyle: "short", timeStyle: "medium" })}</p>}
        {shipment?.courierName && <p>{t("Courier:")}{" "}{shipment.courierName}</p>}
        {shipment?.shippingNotes && <p>{t("Shipping notes:")}{" "}{shipment.shippingNotes}</p>}
        {shipment?.easypostSyncStatus === "TRACKING_UNAVAILABLE" && <p className="notice">{t("Automatic tracking unavailable. An administrator must confirm delivery.")}</p>}
        {order.returnWindowEndsAt && <p>{t("Return window:")}{" "}{order.returnWindowEndsAt > new Date() ? `Active until ${t.date(order.returnWindowEndsAt, { dateStyle: "short", timeStyle: "medium" })}` : t("Ended")}</p>}
        {!vendor.hideEarningsTab && <p>{t("Payout:")}{" "}{order.payouts[0]?.status.replaceAll("_", " ") ?? t("Not scheduled")}</p>}
      </section>
    </div>
    <section className="portal-card vendor-order-detail-products">
      <h2>{t("Products from your shop")}</h2>
      {order.items.map((item) => <article className="vendor-order-detail-item" key={item.id}>
        <div><strong>{item.productName}</strong>
          {item.product.sku && <p>{t("SKU:")}{" "}{item.product.sku}</p>}
          {dimensionSummary(item.product, t) && <p className="item-dimensions">{t.digits(dimensionSummary(item.product, t))}</p>}
          <p>{t("Quantity:")}{" "}{t.num(item.quantity)}</p>
          {item.productVariant && <p>{t("Color:")}{" "}{item.productVariant.color}{" "}{t("· Size:")}{" "}{item.productVariant.size}</p>}
          {!item.productVariant && <p>{t("Product options: None selected")}</p>}
        </div>
        <strong>{t.money(Number(item.unitPrice) * item.quantity)}</strong>
      </article>)}
      {/* The order may include other sellers' items: show only this shop's share, never the full order total. */}
      <p className="vendor-order-detail-total">{t("Your items total:")}{" "}{t.money(order.items.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0))}</p>
    </section>
    <section className="portal-card vendor-order-tracking">
      <h2>{t("Add Tracking Number")}</h2>
      {shipment?.trackingNumber && <p>{t("Current:")}{" "}{getCarrierLabel(shipment.carrier)} · {trackingLink ? <a href={trackingLink} target="_blank" rel="noopener noreferrer">{t("Track package ↗")}</a> : shipment.trackingNumber}</p>}
      {closedShipment ? <p>{t("This shipment is")}{" "}{t.status(shipment.status, shipment.status.toLowerCase())}{" "}{t("and can no longer be changed.")}</p>
        : shipment?.easypostSyncStatus === "TRACKING_UNAVAILABLE" ? <p>{t("Shipment recorded; automatic tracking is unavailable.")}</p>
        : shipment?.easypostTrackerId ? <p>{t("Courier tracking is active. Delivery status is updated automatically by the carrier.")}</p>
        : canShip ? <VendorShipmentForm orderId={order.id} carrier={shipment?.carrier ?? ""} trackingNumber={shipment?.trackingNumber ?? ""} />
          : <p>{t("Tracking can be added once the order is paid or confirmed.")}</p>}
    </section>
    <section className="portal-card vendor-order-timeline">
      <h2>{t("Order timeline")}</h2>
      <ol>{timeline.map((step) => <li key={step.label}><strong>{step.label}</strong>{step.at ? <span> · {t.date(step.at, { timeZone: MARKET_TIMEZONE })}</span> : null}</li>)}</ol>
    </section>
    <section className="portal-card vendor-order-notes">
      <h2>{t("Customer notes / special instructions")}</h2>
      <p>{order.orderNotes || t("No notes or special instructions.")}</p>
    </section>
  </main>;
}
