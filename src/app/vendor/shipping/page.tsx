import { PortalNavigation } from "@/components/PortalNavigation";
import { VendorShipmentForm } from "@/components/VendorShipmentForm";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getT } from "@/lib/i18n/server";

export default async function VendorShippingPage() {
  const t = await getT();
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio")}</span>
    <h1>{t("Shipping center")}</h1>
    <PortalNavigation type="vendor" />
    {!orders.length ? <div className="empty-state">{t("Orders ready for fulfillment will appear here after they are confirmed.")}</div> :
      <div style={{ display: "grid", gap: 12 }}>{orders.map((order) => {
        const shipment = order.shipments[0];
        return <article className="portal-card" key={order.id}>
          <h2>{order.orderNumber}</h2>
          <p>{order.recipientName} · {t.status(order.status, order.status.replaceAll("_", " "))}</p>
          {shipment && <p>{t("Shipment:")}{" "}<strong className="order-shipment-badge">{t.status(shipment.status, shipment.status.replaceAll("_", " "))}</strong>{shipment.deliveredAt ? ` · Delivered ${t.date(shipment.deliveredAt, { dateStyle: "short", timeStyle: "medium" })}` : ""}</p>}
          {shipment?.courierName && <p>{t("Courier:")}{" "}{shipment.courierName}</p>}
          {shipment?.shippingNotes && <p>{t("Shipping notes:")}{" "}{shipment.shippingNotes}</p>}
          {shipment?.easypostSyncStatus === "TRACKING_UNAVAILABLE" && <p className="notice">{t("Automatic tracking unavailable. An administrator must confirm delivery.")}</p>}
          {order.returnWindowEndsAt && <p>{t("Return window:")}{" "}{order.returnWindowEndsAt > new Date() ? `Active until ${t.date(order.returnWindowEndsAt, { dateStyle: "short", timeStyle: "medium" })}` : t("Ended")}</p>}
          {!vendor.hideEarningsTab && <p>{t("Payout:")}{" "}{order.payouts[0]?.status.replaceAll("_", " ") ?? t("Not scheduled")}</p>}
          <p>{[order.addressLine, order.addressLine2, order.city, order.district, order.state, order.postalCode, order.country].filter(Boolean).join(", ")}</p>
          <p>{order.items.map((item) => `${item.productName} × ${item.quantity}`).join(" · ")}</p>
          {shipment?.status === "DELIVERED"
            ? <div className="notice">{t("Delivered")}{" "}{shipment.trackingNumber ? `· ${shipment.carrier} ${shipment.trackingNumber}` : ""}</div>
            : shipment?.easypostSyncStatus === "TRACKING_UNAVAILABLE"
              ? <p>{t("Shipment recorded; automatic tracking is unavailable.")}</p>
            : shipment?.easypostTrackerId
              ? <p>{t("Courier tracking is active. The carrier will update delivery status automatically.")}</p>
              : <VendorShipmentForm orderId={order.id} carrier={shipment?.carrier ?? ""} trackingNumber={shipment?.trackingNumber ?? ""} />}
        </article>;
      })}</div>}
  </main>;
}
