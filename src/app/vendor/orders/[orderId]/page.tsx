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

export default async function VendorOrderDetailsPage({ params }: { params: Promise<{ orderId: string }> }) {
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
          product: { select: { sku: true } },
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
  if (!order) return <main className="subpage"><h1>Order not found</h1><p>This order is not part of your shop.</p><Link href="/vendor/orders">Back to orders</Link></main>;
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Seller studio · Order details</span>
    <h1>{order.orderNumber}</h1>
    <PortalNavigation type="vendor" />
    <div className="vendor-order-detail-actions">
      <Link className="button-primary" href={`/vendor/orders/${order.id}/label`}>Print shipping label</Link>
      <Link className="button-outline" href={`/vendor/orders/${order.id}/packing-slip`}>Print order sheet / Download PDF</Link>
      <Link className="button-outline" href="/vendor/orders">Back to orders</Link>
    </div>
    <div className="vendor-order-detail-grid">
      <section className="portal-card">
        <h2>Customer &amp; shipping address</h2>
        <p>Customer: <strong>{order.user.name ?? order.recipientName}</strong></p>
        <p>Ship to:</p>
        <p><strong>{order.recipientName}</strong></p>
        <p>{order.addressLine}{order.addressLine2 ? `, ${order.addressLine2}` : ""}</p>
        <p>{[order.city, order.district, order.state, order.postalCode].filter(Boolean).join(", ")}</p>
        <p>{order.country}</p>
      </section>
      <section className="portal-card">
        <h2>Order status</h2>
        <p>Order ID: {order.id}</p>
        <p>Order date: {order.createdAt.toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE })}</p>
        <p>Payment: {paymentStatusLabel(order)} · Method: {paymentMethodLabel(order.paymentMethod)}</p>
        <p>Shipping: <strong className="order-shipment-badge">{(shipment?.status ?? order.status).replaceAll("_", " ")}</strong></p>
        {shipment?.trackingNumber && <p>Tracking: {getCarrierLabel(shipment.carrier)} · {shipment.status.replaceAll("_", " ")} {trackingLink ? <a href={trackingLink} target="_blank" rel="noopener noreferrer">{shipment.trackingNumber} ↗</a> : shipment.trackingNumber}</p>}
        {shipment?.estimatedDeliveryAt && <p>Estimated delivery: {shipment.estimatedDeliveryAt.toLocaleDateString()}</p>}
        {shipment?.deliveredAt && <p>Courier delivery date: {shipment.deliveredAt.toLocaleString()}</p>}
        {shipment?.courierName && <p>Courier: {shipment.courierName}</p>}
        {shipment?.shippingNotes && <p>Shipping notes: {shipment.shippingNotes}</p>}
        {shipment?.easypostSyncStatus === "TRACKING_UNAVAILABLE" && <p className="notice">Automatic tracking unavailable. An administrator must confirm delivery.</p>}
        {order.returnWindowEndsAt && <p>Return window: {order.returnWindowEndsAt > new Date() ? `Active until ${order.returnWindowEndsAt.toLocaleString()}` : "Ended"}</p>}
        {!vendor.hideEarningsTab && <p>Payout: {order.payouts[0]?.status.replaceAll("_", " ") ?? "Not scheduled"}</p>}
      </section>
    </div>
    <section className="portal-card vendor-order-detail-products">
      <h2>Products from your shop</h2>
      {order.items.map((item) => <article className="vendor-order-detail-item" key={item.id}>
        <div><strong>{item.productName}</strong>
          {item.product.sku && <p>SKU: {item.product.sku}</p>}
          <p>Quantity: {item.quantity}</p>
          {item.productVariant && <p>Color: {item.productVariant.color} · Size: {item.productVariant.size}</p>}
          {!item.productVariant && <p>Product options: None selected</p>}
        </div>
        <strong>{formatCurrency(Number(item.unitPrice) * item.quantity)}</strong>
      </article>)}
      {/* The order may include other sellers' items: show only this shop's share, never the full order total. */}
      <p className="vendor-order-detail-total">Your items total: {formatCurrency(order.items.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0))}</p>
    </section>
    <section className="portal-card vendor-order-tracking">
      <h2>Add Tracking Number</h2>
      {shipment?.trackingNumber && <p>Current: {getCarrierLabel(shipment.carrier)} · {trackingLink ? <a href={trackingLink} target="_blank" rel="noopener noreferrer">Track package ↗</a> : shipment.trackingNumber}</p>}
      {closedShipment ? <p>This shipment is {shipment.status.toLowerCase()} and can no longer be changed.</p>
        : shipment?.easypostSyncStatus === "TRACKING_UNAVAILABLE" ? <p>Shipment recorded; automatic tracking is unavailable.</p>
        : shipment?.easypostTrackerId ? <p>Courier tracking is active. Delivery status is updated automatically by the carrier.</p>
        : canShip ? <VendorShipmentForm orderId={order.id} carrier={shipment?.carrier ?? ""} trackingNumber={shipment?.trackingNumber ?? ""} />
          : <p>Tracking can be added once the order is paid or confirmed.</p>}
    </section>
    <section className="portal-card vendor-order-timeline">
      <h2>Order timeline</h2>
      <ol>{timeline.map((step) => <li key={step.label}><strong>{step.label}</strong>{step.at ? <span> · {step.at.toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE })}</span> : null}</li>)}</ol>
    </section>
    <section className="portal-card vendor-order-notes">
      <h2>Customer notes / special instructions</h2>
      <p>{order.orderNotes || "No notes or special instructions."}</p>
    </section>
  </main>;
}
