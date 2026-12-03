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
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";

export default async function AdminOrdersPage() {
  await requireAdmin();
  const orders = await prisma.order.findMany({
    include: {
      user: { select: { name: true, email: true, isGuest: true } },
      items: { include: { product: { select: { sku: true } }, vendor: { select: { name: true } } } },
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace operations</span>
    <h1>Orders</h1>
    <PortalNavigation type="admin" />
    <section className="portal-card" aria-label="Shipment monitoring">
      <h2>Shipment monitoring</h2>
      <p>Pending shipments: {shipmentCounts.pending} · In transit: {shipmentCounts.inTransit} · Delivered: {shipmentCounts.delivered}</p>
      <p>Return window active: {shipmentCounts.returnWindow} · Payouts ready: {shipmentCounts.payoutReady} · Payouts released: {shipmentCounts.payoutReleased}</p>
      {shipments.length > 0 && <p>Showing shipments from the latest 100 orders.</p>}
      {shipments.length > 0 && <div style={{ display: "grid", gap: 12 }}>
        {shipments.map((shipment) => <div key={shipment.id} className="portal-card">
          <p>
            {shipment.order.orderNumber} · {shipment.vendor.name} · {shipment.carrier ?? "Carrier unavailable"} · {shipment.trackingNumber ?? "No tracking number"} · {adminShipmentStatusLabels[shipment.status as keyof typeof adminShipmentStatusLabels] ?? shipment.status.replaceAll("_", " ")}
            {shipment.deliveredAt ? ` · Delivered ${shipment.deliveredAt.toLocaleString()}` : ""}
            {shipment.estimatedDeliveryAt ? ` · Estimated ${shipment.estimatedDeliveryAt.toLocaleDateString()}` : ""}
            {shipment.order.returnWindowEndsAt ? ` · Return window ends ${shipment.order.returnWindowEndsAt.toLocaleString()}` : ""}
            {` · Payout ${shipment.order.payouts.find((payout) => payout.vendorId === shipment.vendorId)?.status ?? "HELD"}`}
          </p>
          <AdminShipmentStatusOverride key={`${shipment.id}-${shipment.status}`} shipmentId={shipment.id} status={shipment.status} />
          {shipment.statusAudits.length > 0 && <details style={{ marginTop: 10 }}>
            <summary>Manual status audit history</summary>
            {shipment.statusAudits.map((audit) => <p key={audit.id}>
              {audit.actor.name ?? audit.actor.email ?? "Admin"} · {audit.oldStatus.replaceAll("_", " ")} → {audit.newStatus.replaceAll("_", " ")} · {audit.createdAt.toLocaleString()} · Reason: {audit.reason}
            </p>)}
          </details>}
        </div>)}
      </div>}
    </section>
    {orders.length > 0 && <section className="portal-card" aria-label="Payments" style={{ overflowX: "auto" }}>
      <h2>Payments</h2>
      <table className="admin-payments-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ textAlign: "left" }}>
            <th scope="col">Order #</th>
            <th scope="col">Customer</th>
            <th scope="col">Vendor</th>
            <th scope="col">Payment Method</th>
            <th scope="col">Payment Provider</th>
            <th scope="col">Transaction ID</th>
            <th scope="col">Payment Status</th>
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => <tr key={order.id} style={{ borderTop: "1px solid #e2e8e4" }}>
            <td>{order.orderNumber}</td>
            <td>{order.user.name ?? order.recipientName}{order.guestCheckout && <> <small style={{ padding: "1px 8px", borderRadius: 999, background: "#eef4ff", color: "#1d4ed8", fontWeight: 700 }}>Guest</small></>}<br /><small>{order.user.email}</small>{order.phone && <><br /><small>{order.phone}</small></>}</td>
            <td>{[...new Set(order.items.map((item) => item.vendor?.name).filter(Boolean))].join(", ") || "Marketplace"}</td>
            <td>{paymentMethodLabel(order.paymentMethod)}</td>
            <td>{paymentProviderName(order.paymentProvider) ?? "—"}</td>
            <td><code style={{ wordBreak: "break-all" }}>{paymentTransactionReference(order) ?? "—"}</code></td>
            <td>{order.paymentStatus}<br /><small>{paymentStatusLabel(order)}</small></td>
            <td>{formatCurrency(Number(order.total))}</td>
          </tr>)}
        </tbody>
      </table>
    </section>}
    {!orders.length ? <div className="empty-state">No customer orders yet.</div> :
      <div style={{ display: "grid", gap: 12 }}>{orders.map((order) => <article className="portal-card" key={order.id}>
        <h2>{order.orderNumber}</h2>
        <p>{order.guestCheckout ? <>Guest checkout{order.user.isGuest ? "" : " (customer has since created an account)"}</> : "Customer account"}: {order.user.name ?? "Name unavailable"} · {order.user.email} · {order.phone || "No phone"}</p>
        <p>Ship to: {order.recipientName} · {order.phone} · {[order.addressLine, order.addressLine2, order.city, order.district, order.state, order.postalCode, order.country].filter(Boolean).join(", ")}</p>
        {order.billingAddress && <p>Bill to: {order.billingAddress.name} · {[order.billingAddress.addressLine, order.billingAddress.addressLine2, order.billingAddress.city, order.billingAddress.district, order.billingAddress.state, order.billingAddress.postalCode, order.billingAddress.country].filter(Boolean).join(", ")}</p>}
        {order.orderNotes && <p>Order notes: {order.orderNotes}</p>}
        <p>{order.createdAt.toLocaleDateString()} · Subtotal {formatCurrency(Number(order.subtotal))} · Shipping {Number(order.shipping) > 0 ? formatCurrency(Number(order.shipping)) : "Free"}{Number(order.tax) > 0 ? ` · Tax ${formatCurrency(Number(order.tax))}` : ""} · <strong>Total {formatCurrency(Number(order.total))}</strong></p>
        <p>{order.items.map((item) => `${item.productName} × ${item.quantity}${item.product.sku ? ` (SKU: ${item.product.sku})` : ""}`).join(" · ")}</p>
        <p>Order status: <strong className="order-shipment-badge">{order.status.replaceAll("_", " ")}</strong> · {paymentStatusLabel(order)}</p>
        <p>Payment method: {paymentMethodLabel(order.paymentMethod)} · Provider: {paymentProviderName(order.paymentProvider) ?? "—"} · Transaction ID: {paymentTransactionReference(order) ?? "—"}{order.paypalOrderId ? ` · PayPal order ${order.paypalOrderId}` : ""}</p>
        {order.payouts.map((payout) => {
          const settled = ["TRANSFERRED", "PARTIALLY_REVERSED", "REVERSED"].includes(payout.status);
          // Paid payouts show what was recorded; open payouts show the vendor's current payout route.
          const route = settled
            ? { payoutMethod: payout.payoutMethod, payoutProvider: payout.payoutProvider, payoutDestination: payout.payoutDestination }
            : resolvePayoutRoute(payout.vendor, order);
          return <div key={payout.id}>
            <p>
              Vendor payout: {payout.vendor.name} · {formatCurrency(Number(payout.amount))} · {payout.status.replaceAll("_", " ")}
              {" · "}Method: {payoutMethodLabels[route.payoutMethod]} · Provider: {payoutProviderLabels[route.payoutProvider]}
              {" · "}Destination: {route.payoutDestination ?? "not configured"}
              {payout.payoutTransactionId ? ` · Transaction ${payout.payoutTransactionId}` : ""}
            </p>
            {order.status === "PAYOUT_READY" && ["READY", "FAILED"].includes(payout.status) && payout.transferStatus !== "PROCESSING" && <AdminPayoutApproval
              payoutId={payout.id}
              method={route.payoutMethod}
              destination={route.payoutDestination}
            />}
          </div>;
        })}
        {order.shipments.map((shipment) => {
          const trackingUrl = resolveTrackingUrl(shipment);
          return <section key={shipment.id} aria-label={`Tracking for ${shipment.vendor.name}`} style={{ borderTop: "1px solid #e2e8e4", marginTop: 12, paddingTop: 12 }}>
            <h3>{shipment.vendor.name} shipment</h3>
            <p>Carrier: {shipment.courierName || getCarrierLabel(shipment.carrier) || "Not available"}</p>
            <p>Tracking number: {shipment.trackingNumber || "Not available"}</p>
            <p>Tracking status: <strong className="order-shipment-badge">{shipment.status.replaceAll("_", " ")}</strong>
              {shipment.easypostTrackerId && shipment.easypostStatus ? ` · EasyPost: ${shipment.easypostStatus.replaceAll("_", " ")}` : ""}
            </p>
            <p>Last tracking update: {shipment.lastTrackedAt ? shipment.lastTrackedAt.toLocaleString() : "Not available"}</p>
            {shipment.easypostSyncStatus === "TRACKING_UNAVAILABLE" && <p className="notice">Automatic tracking unavailable. Confirm delivery manually after verification.</p>}
            {shipment.shippingNotes && <p>Shipping notes: {shipment.shippingNotes}</p>}
            {shipment.deliveredAt && <p>Delivered: {shipment.deliveredAt.toLocaleString()}</p>}
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              {trackingUrl && <a className="button-outline" href={trackingUrl} target="_blank" rel="noopener noreferrer">View Tracking</a>}
              {shipment.trackingNumber && <CopyTrackingNumber trackingNumber={shipment.trackingNumber} />}
            </div>
          </section>;
        })}
        <AdminOrderAction orderId={order.id} status={order.status} />
      </article>)}</div>}
  </main>;
}
