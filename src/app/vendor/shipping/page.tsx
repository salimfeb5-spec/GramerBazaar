import { PortalNavigation } from "@/components/PortalNavigation";
import { VendorShipmentForm } from "@/components/VendorShipmentForm";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";

export default async function VendorShippingPage() {
  const { vendor } = await requireVendor();
  const orders = await prisma.order.findMany({
    where: { items: { some: { vendorId: vendor.id } }, OR: [{ status: { in: ["PAID", "CONFIRMED", "PROCESSING", "SHIPPED"] } }, { status: "PENDING", paymentMethod: "CASH_ON_DELIVERY" }] },
    select: {
      id: true,
      orderNumber: true,
      recipientName: true,
      addressLine: true,
      addressLine2: true,
      city: true,
      state: true,
      district: true,
      postalCode: true,
      country: true,
      status: true,
      returnWindowEndsAt: true,
      items: { where: { vendorId: vendor.id } },
      shipments: { where: { vendorId: vendor.id } },
      payouts: { where: { vendorId: vendor.id }, select: { status: true } }
    },
    orderBy: { createdAt: "desc" },
    take: 100
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Seller studio</span>
    <h1>Shipping center</h1>
    <PortalNavigation type="vendor" />
    {!orders.length ? <div className="empty-state">Orders ready for fulfillment will appear here after they are confirmed.</div> :
      <div style={{ display: "grid", gap: 12 }}>{orders.map((order) => {
        const shipment = order.shipments[0];
        return <article className="portal-card" key={order.id}>
          <h2>{order.orderNumber}</h2>
          <p>{order.recipientName} · {order.status.replaceAll("_", " ")}</p>
          {shipment && <p>Shipment: <strong className="order-shipment-badge">{shipment.status.replaceAll("_", " ")}</strong>{shipment.deliveredAt ? ` · Delivered ${shipment.deliveredAt.toLocaleString()}` : ""}</p>}
          {shipment?.courierName && <p>Courier: {shipment.courierName}</p>}
          {shipment?.shippingNotes && <p>Shipping notes: {shipment.shippingNotes}</p>}
          {shipment?.easypostSyncStatus === "TRACKING_UNAVAILABLE" && <p className="notice">Automatic tracking unavailable. An administrator must confirm delivery.</p>}
          {order.returnWindowEndsAt && <p>Return window: {order.returnWindowEndsAt > new Date() ? `Active until ${order.returnWindowEndsAt.toLocaleString()}` : "Ended"}</p>}
          {!vendor.hideEarningsTab && <p>Payout: {order.payouts[0]?.status.replaceAll("_", " ") ?? "Not scheduled"}</p>}
          <p>{[order.addressLine, order.addressLine2, order.city, order.district, order.state, order.postalCode, order.country].filter(Boolean).join(", ")}</p>
          <p>{order.items.map((item) => `${item.productName} × ${item.quantity}`).join(" · ")}</p>
          {shipment?.status === "DELIVERED"
            ? <div className="notice">Delivered {shipment.trackingNumber ? `· ${shipment.carrier} ${shipment.trackingNumber}` : ""}</div>
            : shipment?.easypostSyncStatus === "TRACKING_UNAVAILABLE"
              ? <p>Shipment recorded; automatic tracking is unavailable.</p>
            : shipment?.easypostTrackerId
              ? <p>Courier tracking is active. The carrier will update delivery status automatically.</p>
              : <VendorShipmentForm orderId={order.id} carrier={shipment?.carrier ?? ""} trackingNumber={shipment?.trackingNumber ?? ""} />}
        </article>;
      })}</div>}
  </main>;
}
