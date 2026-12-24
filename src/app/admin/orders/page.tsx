import { dimensionSummary } from "@/lib/product-dimensions";
import Link from "next/link";
import { AdminOrderAction } from "@/components/AdminOrderAction";
import { paymentMethodLabel, paymentProviderName, paymentStatusLabel, paymentTransactionReference } from "@/lib/payment-methods";
import { payoutMethodLabels, payoutProviderLabels, resolvePayoutRoute } from "@/lib/payout-routing";
import { AdminShipmentStatusOverride } from "@/components/AdminShipmentStatusOverride";
import { AdminOrdersAutoRefresh, CopyTrackingNumber } from "@/components/AdminOrderTrackingControls";
import { AdminPayoutApproval } from "@/components/AdminPayoutApproval";
import { PortalNavigation } from "@/components/PortalNavigation";
import { adminShipmentStatusLabels } from "@/lib/admin-shipment-status";
import { getCarrierLabel, resolveTrackingUrl } from "@/lib/carriers";
import { requireAdmin } from "@/lib/portal-access";
import { isOwnerRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { getT } from "@/lib/i18n/server";

export default async function AdminOrdersPage({ searchParams }: { searchParams?: Promise<{ store?: string }> }) {
  const t = await getT();
  // Admin → Stores → Manage store → "Orders": orders containing that store's items.
  const storeFilter = String((await searchParams)?.store ?? "").trim().slice(0, 60);
  const storeName = storeFilter ? (await prisma.vendor.findUnique({ where: { id: storeFilter }, select: { name: true } }))?.name ?? null : null;
  const session = await requireAdmin();
  // Approving a vendor payout is Payout Management: Master Admin only (the API enforces it too).
  const master = isOwnerRole(session.user.role);
  const orders = await prisma.order.findMany({
    where: storeFilter ? { items: { some: { vendorId: storeFilter } } } : undefined,
    include: {
      user: { select: { name: true, email: true, isGuest: true } },
      items: { include: { product: { select: { sku: true, itemLength: true, itemWidth: true, itemHeight: true, shippingLength: true, shippingWidth: true, shippingHeight: true, shippingWeight: true, lengthUnit: true, weightUnit: true } }, vendor: { select: { name: true } } } },
      billingAddress: true,
      shipments: {
        include: {
          vendor: { select: { name: true } },
          statusAudits: {
            include: { actor: { select: { name: true, email: true } } },
            orderBy: { createdAt: "desc" },
            take: 5
          }
        }
      },
      payouts: {
        select: {
          id: true, vendorId: true, status: true, amount: true, payoutMethod: true, payoutProvider: true, payoutDestination: true, payoutTransactionId: true, transferStatus: true,
          vendor: { select: { name: true, stripeAccountId: true, paypalEmail: true, venmoUsername: true, payoutMethod: true } }
        }
      }
    },
    orderBy: { createdAt: "desc" },
    take: 100
  });
  const [pendingShipments, inTransitShipments, deliveredShipments, returnWindowOrders, readyPayouts, releasedPayouts] = await Promise.all([
    prisma.shipment.count({ where: { status: { in: ["PENDING", "SHIPPED", "LABEL_CREATED", "TRACKING_UNAVAILABLE"] } } }),
    prisma.shipment.count({ where: { status: { in: ["IN_TRANSIT", "OUT_FOR_DELIVERY", "FAILED_ATTEMPT", "AVAILABLE_FOR_PICKUP", "EXCEPTION"] } } }),
    prisma.shipment.count({ where: { status: "DELIVERED" } }),
    prisma.order.count({ where: { status: "RETURN_WINDOW_ACTIVE" } }),
    prisma.vendorPayout.count({ where: { status: "READY" } }),
    prisma.vendorPayout.count({ where: { status: "TRANSFERRED" } })
  ]);
  const shipments = orders.flatMap((order) => order.shipments.map((shipment) => ({ ...shipment, order })));
  const shipmentCounts = {
    pending: pendingShipments,
    inTransit: inTransitShipments,
    delivered: deliveredShipments,
    returnWindow: returnWindowOrders,
    payoutReady: readyPayouts,
    payoutReleased: releasedPayouts
  };
  return <main className="subpage">
    <AdminOrdersAutoRefresh />
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Orders")}</h1>
    <PortalNavigation type="admin" />
    {storeFilter ? <p style={{ marginTop: 12 }}>{t("Store")}: <strong>{storeName ?? storeFilter}</strong> · <Link href="/admin/orders">{t("Show all stores")}</Link></p> : null}
    <section className="portal-card" aria-label={t("Shipment monitoring")}>
      <h2>{t("Shipment monitoring")}</h2>
      <p>{t("Pending shipments:")}{" "}{t.num(shipmentCounts.pending)}{" "}{t("· In transit:")}{" "}{t.num(shipmentCounts.inTransit)}{" "}{t("· Delivered:")}{" "}{t.num(shipmentCounts.delivered)}</p>
      <p>{t("Return window active:")}{" "}{t.num(shipmentCounts.returnWindow)}{" "}{t("· Payouts ready:")}{" "}{t.num(shipmentCounts.payoutReady)}{" "}{t("· Payouts released:")}{" "}{t.num(shipmentCounts.payoutReleased)}</p>
      {shipments.length > 0 && <p>{t("Showing shipments from the latest 100 orders.")}</p>}
      {shipments.length > 0 && <div style={{ display: "grid", gap: 12 }}>
        {shipments.map((shipment) => <div key={shipment.id} className="portal-card">
          <p>
            {shipment.order.orderNumber} · {shipment.vendor.name} · {shipment.carrier ?? t("Carrier unavailable")} · {shipment.trackingNumber ?? t("No tracking number")} · {adminShipmentStatusLabels[shipment.status as keyof typeof adminShipmentStatusLabels] ?? shipment.status.replaceAll("_", " ")}
            {shipment.deliveredAt ? ` · Delivered ${t.date(shipment.deliveredAt, { dateStyle: "short", timeStyle: "medium" })}` : ""}
            {shipment.estimatedDeliveryAt ? ` · Estimated ${t.date(shipment.estimatedDeliveryAt, { year: "numeric", month: "numeric", day: "numeric" })}` : ""}
            {shipment.order.returnWindowEndsAt ? ` · Return window ends ${t.date(shipment.order.returnWindowEndsAt, { dateStyle: "short", timeStyle: "medium" })}` : ""}
            {` · Payout ${shipment.order.payouts.find((payout) => payout.vendorId === shipment.vendorId)?.status ?? "HELD"}`}
          </p>
          <AdminShipmentStatusOverride key={`${shipment.id}-${shipment.status}`} shipmentId={shipment.id} status={shipment.status} />
          {shipment.statusAudits.length > 0 && <details style={{ marginTop: 10 }}>
            <summary>{t("Manual status audit history")}</summary>
            {shipment.statusAudits.map((audit) => <p key={audit.id}>
              {audit.actor.name ?? audit.actor.email ?? t("Admin")} · {audit.oldStatus.replaceAll("_", " ")} → {audit.newStatus.replaceAll("_", " ")} · {t.date(audit.createdAt, { dateStyle: "short", timeStyle: "medium" })}{" "}{t("· Reason:")}{" "}{t.status(audit.reason)}
            </p>)}
          </details>}
        </div>)}
      </div>}
    </section>
    {orders.length > 0 && <section className="portal-card" aria-label={t("Payments")} style={{ overflowX: "auto" }}>
      <h2>{t("Payments")}</h2>
      <table className="admin-payments-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ textAlign: "left" }}>
            <th scope="col">{t("Order #")}</th>
            <th scope="col">{t("Customer")}</th>
            <th scope="col">{t("Vendor")}</th>
            <th scope="col">{t("Payment Method")}</th>
            <th scope="col">{t("Payment Provider")}</th>
            <th scope="col">{t("Transaction ID")}</th>
            <th scope="col">{t("Payment Status")}</th>
            <th scope="col">{t("Total")}</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => <tr key={order.id} style={{ borderTop: "1px solid #e2e8e4" }}>
            <td>{order.orderNumber}</td>
            <td>{order.user.name ?? order.recipientName}{order.guestCheckout && <> <small style={{ padding: "1px 8px", borderRadius: 999, background: "#eef4ff", color: "#1d4ed8", fontWeight: 700 }}>{t("Guest")}</small></>}<br /><small>{order.user.email}</small>{order.phone && <><br /><small>{order.phone}</small></>}</td>
            <td>{[...new Set(order.items.map((item) => item.vendor?.name).filter(Boolean))].join(", ") || t("Marketplace")}</td>
            <td>{paymentMethodLabel(order.paymentMethod)}</td>
            <td>{paymentProviderName(order.paymentProvider) ?? "—"}</td>
            <td><code style={{ wordBreak: "break-all" }}>{paymentTransactionReference(order) ?? "—"}</code></td>
            <td>{order.paymentStatus}<br /><small>{paymentStatusLabel(order)}</small></td>
            <td>{t.money(Number(order.total))}</td>
          </tr>)}
        </tbody>
      </table>
    </section>}
    {!orders.length ? <div className="empty-state">{t("No customer orders yet.")}</div> :
      <div style={{ display: "grid", gap: 12 }}>{orders.map((order) => <article className="portal-card" key={order.id}>
        <h2>{order.orderNumber}</h2>
        <p>{order.guestCheckout ? <>{t("Guest checkout")}{order.user.isGuest ? "" : t(" (customer has since created an account)")}</> : t("Customer account")}: {order.user.name ?? t("Name unavailable")} · {order.user.email} · {order.phone || t("No phone")}</p>
        <p>{t("Ship to:")}{" "}{order.recipientName} · {order.phone} · {[order.addressLine, order.addressLine2, order.city, order.district, order.state, order.postalCode, order.country].filter(Boolean).join(", ")}</p>
        {order.billingAddress && <p>{t("Bill to:")}{" "}{order.billingAddress.name} · {[order.billingAddress.addressLine, order.billingAddress.addressLine2, order.billingAddress.city, order.billingAddress.district, order.billingAddress.state, order.billingAddress.postalCode, order.billingAddress.country].filter(Boolean).join(", ")}</p>}
        {order.orderNotes && <p>{t("Order notes:")}{" "}{order.orderNotes}</p>}
        <p>{t.date(order.createdAt, { year: "numeric", month: "numeric", day: "numeric" })}{" "}{t("· Subtotal")}{" "}{t.money(Number(order.subtotal))}{" "}{t("· Shipping")}{" "}{Number(order.shipping) > 0 ? t.money(Number(order.shipping)) : t("Free")}{Number(order.tax) > 0 ? ` · Tax ${t.money(Number(order.tax))}` : ""}{Number(order.discount) > 0 ? ` · ${t("Coupon")} ${order.couponCode ?? ""} −${t.money(Number(order.discount))}` : ""} · <strong>{t("Total")}{" "}{t.money(Number(order.total))}</strong></p>
        <p>{order.items.map((item) => `${item.productName} × ${item.quantity}${item.product.sku ? ` (SKU: ${item.product.sku})` : ""}`).join(" · ")}</p>
        {order.items.some((item) => dimensionSummary(item.product)) && <ul className="item-dimensions" style={{ margin: "4px 0 0", paddingLeft: 16 }}>{order.items.filter((item) => dimensionSummary(item.product)).map((item) => <li key={item.id}>{item.productName}: {t.digits(dimensionSummary(item.product, t))}</li>)}</ul>}
        <p>{t("Order status:")}{" "}<strong className="order-shipment-badge">{t.status(order.status, order.status.replaceAll("_", " "))}</strong> · {paymentStatusLabel(order)}</p>
        <p>{t("Payment method:")}{" "}{paymentMethodLabel(order.paymentMethod)}{" "}{t("· Provider:")}{" "}{paymentProviderName(order.paymentProvider) ?? "—"}{" "}{t("· Transaction ID:")}{" "}{paymentTransactionReference(order) ?? "—"}{order.paypalOrderId ? ` · PayPal order ${order.paypalOrderId}` : ""}</p>
        {order.payouts.map((payout) => {
          const settled = ["TRANSFERRED", "PARTIALLY_REVERSED", "REVERSED"].includes(payout.status);
          // Paid payouts show what was recorded; open payouts show the vendor's current payout route.
          const route = settled
            ? { payoutMethod: payout.payoutMethod, payoutProvider: payout.payoutProvider, payoutDestination: payout.payoutDestination }
            : resolvePayoutRoute(payout.vendor, order);
          return <div key={payout.id}>
            <p>{t("Vendor payout:")}{" "}{payout.vendor.name} · {t.money(Number(payout.amount))} · {t.status(payout.status, payout.status.replaceAll("_", " "))}
              {" · "}{t("Method:")}{" "}{t(payoutMethodLabels[route.payoutMethod])}{" "}{t("· Provider:")}{" "}{t(payoutProviderLabels[route.payoutProvider])}
              {" · "}{t("Destination:")}{" "}{route.payoutDestination ?? t("not configured")}
              {payout.payoutTransactionId ? ` · Transaction ${payout.payoutTransactionId}` : ""}
            </p>
            {master && order.status === "PAYOUT_READY" && ["READY", "FAILED"].includes(payout.status) && payout.transferStatus !== "PROCESSING" && <AdminPayoutApproval
              payoutId={payout.id}
              method={route.payoutMethod}
              destination={route.payoutDestination}
            />}
          </div>;
        })}
        {order.shipments.map((shipment) => {
          const trackingUrl = resolveTrackingUrl(shipment);
          return <section key={shipment.id} aria-label={`Tracking for ${shipment.vendor.name}`} style={{ borderTop: "1px solid #e2e8e4", marginTop: 12, paddingTop: 12 }}>
            <h3>{shipment.vendor.name}{" "}{t("shipment")}</h3>
            <p>{t("Carrier:")}{" "}{shipment.courierName || getCarrierLabel(shipment.carrier) || t("Not available")}</p>
            <p>{t("Tracking number:")}{" "}{shipment.trackingNumber || t("Not available")}</p>
            <p>{t("Tracking status:")}{" "}<strong className="order-shipment-badge">{t.status(shipment.status, shipment.status.replaceAll("_", " "))}</strong>
              {shipment.easypostTrackerId && shipment.easypostStatus ? ` · EasyPost: ${shipment.easypostStatus.replaceAll("_", " ")}` : ""}
            </p>
            <p>{t("Last tracking update:")}{" "}{shipment.lastTrackedAt ? t.date(shipment.lastTrackedAt, { dateStyle: "short", timeStyle: "medium" }) : t("Not available")}</p>
            {shipment.easypostSyncStatus === "TRACKING_UNAVAILABLE" && <p className="notice">{t("Automatic tracking unavailable. Confirm delivery manually after verification.")}</p>}
            {shipment.shippingNotes && <p>{t("Shipping notes:")}{" "}{shipment.shippingNotes}</p>}
            {shipment.deliveredAt && <p>{t("Delivered:")}{" "}{t.date(shipment.deliveredAt, { dateStyle: "short", timeStyle: "medium" })}</p>}
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              {trackingUrl && <a className="button-outline" href={trackingUrl} target="_blank" rel="noopener noreferrer">{t("View Tracking")}</a>}
              {shipment.trackingNumber && <CopyTrackingNumber trackingNumber={shipment.trackingNumber} />}
            </div>
          </section>;
        })}
        <AdminOrderAction orderId={order.id} status={order.status} />
      </article>)}</div>}
  </main>;
}
