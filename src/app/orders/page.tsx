import Link from "next/link";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { ClearCartAfterOrder } from "@/components/ClearCartAfterOrder";
import { ReturnRequestForm } from "@/components/ReturnRequestForm";
import { DeliveryConfirmationActions } from "@/components/DeliveryConfirmationActions";
import { TrackingPanel } from "@/components/TrackingPanel";
import { noIndexMetadata } from "@/lib/seo";
import { paymentStatusLabel } from "@/lib/payment-methods";

export const metadata = { ...noIndexMetadata, title: "Your orders and tracking", description: "View your orders and available shipment tracking." };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ placed?: string; payment?: string }> }) {
  const query = await searchParams;
  const session = await auth();
  if (!session?.user?.id) return <main className="subpage information-page"><nav className="information-breadcrumb" aria-label="Breadcrumb"><Link href="/">Home</Link><span aria-hidden="true">/</span><span aria-current="page">Track Order</span></nav><header className="information-hero"><h1>Track your order</h1><p>Sign in to see your orders and shipment information provided by your vendors.</p></header><div className="empty-state">Sign in to see your orders.<p><Link className="button-primary" href="/login?callbackUrl=/orders">Sign in</Link></p><p>Checked out as a guest? <Link href="/order-status">Find your guest order</Link> — or use the link in your order email.</p></div></main>;
  const orders = await prisma.order.findMany({
    where: { userId: session.user.id },
    include: {
      items: { include: { product: { select: { sku: true } } } },
      shipments: {
        select: {
          id: true, carrier: true, trackingNumber: true, trackingUrl: true, status: true, deliveredAt: true,
          estimatedDeliveryAt: true, courierName: true, shippingNotes: true, easypostSyncStatus: true,
          trackingEvents: { orderBy: { checkpointAt: "desc" }, take: 20 }
        }
      },
      returnCases: {
        select: {
          id: true,
          requestType: true,
          status: true,
          refundAmount: true,
          replacementTrackingNumber: true,
          refunds: { select: { amount: true, status: true, createdAt: true }, orderBy: { createdAt: "desc" } }
        }
      },
      deliveryDisputes: {
        select: {
          id: true,
          status: true,
          reason: true,
          resolution: true,
          createdAt: true,
          refundRecord: { select: { amount: true, status: true } }
        },
        orderBy: { createdAt: "desc" }
      },
      stripeDisputes: { select: { stripeDisputeId: true, status: true, reason: true }, orderBy: { createdAt: "desc" } },
      paypalDisputes: { select: { paypalDisputeId: true, status: true, reason: true, outcome: true, provider: true }, orderBy: { createdAt: "desc" } }
    },
    orderBy: { createdAt: "desc" }
  });
  const refundTotalByOrder = new Map(orders.map((order) => [
    order.id,
    order.returnCases.reduce((sum, item) => sum + Number(item.refundAmount), 0) +
      order.deliveryDisputes.reduce((sum, item) => sum + Number(item.refundRecord?.status === "succeeded" ? item.refundRecord.amount : 0), 0)
  ]));
  const currentTime = new Date().getTime();
  return <main className="subpage">
    <nav className="information-breadcrumb" aria-label="Breadcrumb"><Link href="/">Home</Link><span aria-hidden="true">/</span><span aria-current="page">Your orders</span></nav>
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Your account</span>
    <h1>Your orders</h1>
    <p>View each order&apos;s status and carrier tracking information when supplied by the vendor.</p>
    <p><Link className="button-outline" href="/account/returns">Open Return Center</Link></p>
    {query.placed === "1" && <><ClearCartAfterOrder /><div className="notice">{query.payment === "processing" ? "Your payment is being confirmed. We’ll update your order as soon as Stripe reports the result." : query.payment === "pending" ? "PayPal is still confirming your payment. Your order updates automatically once it is confirmed." : "Your order was placed. We’ll keep you updated as it moves along."}</div></>}
    {!orders.length ? <div className="empty-state">No orders yet. Your next favorite is waiting.<p><Link className="button-primary" href="/search">Explore the Bazaar</Link></p></div> :
      <div style={{ display: "grid", gap: 14, marginTop: 23 }}>{orders.map((order) => <article className="portal-card" key={order.id}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <div><strong style={{ fontSize: 13 }}>{order.orderNumber}</strong><p style={{ color: "#758078", fontSize: 10 }}>{order.createdAt.toLocaleDateString()} · {order.items.length} items</p></div>
          <div style={{ textAlign: "right" }}><strong>{formatCurrency(Number(order.total))}</strong><p style={{ color: "var(--primary-dark)", fontSize: 10 }}>{order.status.replaceAll("_", " ")}</p><p style={{ color: "#758078", fontSize: 10 }}>{paymentStatusLabel(order)}</p></div>
        </div>
        <div style={{ borderTop: "1px solid #edf0eb", paddingTop: 9, color: "#758078", fontSize: 11 }}>
          <p>Products {formatCurrency(Number(order.subtotal))} · Shipping {formatCurrency(Number(order.shipping))} · Tax {formatCurrency(Number(order.tax))} · Discount {formatCurrency(Number(order.discount))}</p>
          <p>Refunded {formatCurrency(refundTotalByOrder.get(order.id) ?? 0)} · Final paid {formatCurrency(Math.max(0, Number(order.total) - (refundTotalByOrder.get(order.id) ?? 0)))}</p>
          <TrackingPanel shipments={order.shipments} />
          <p><Link className="button-outline" href={`/orders/${order.id}`}>View order details</Link></p>
          {(order.status === "DELIVERY_PENDING_CONFIRMATION" ||
            (order.status === "RETURN_WINDOW_ACTIVE" && order.disputeWindowEndsAt && order.disputeWindowEndsAt > new Date())) &&
            <DeliveryConfirmationActions
              orderId={order.id}
              allowAccept={order.status === "DELIVERY_PENDING_CONFIRMATION"}
              disputeOpen={order.deliveryDisputes.some((item) => ["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW", "REFUND_APPROVED", "CARRIER_LOSS"].includes(item.status))}
            />}
          {order.status === "RETURN_WINDOW_ACTIVE" && order.returnWindowEndsAt && <p>Return window ends {order.returnWindowEndsAt.toLocaleString()} · {Math.max(0, Math.ceil((order.returnWindowEndsAt.getTime() - currentTime) / 86400000))} days remaining</p>}
          {order.deliveryDisputes.map((dispute) => <p key={dispute.id}>Delivery dispute: {dispute.status.replaceAll("_", " ")} · {dispute.reason.replaceAll("_", " ")}{dispute.resolution ? ` · ${dispute.resolution}` : ""}{dispute.refundRecord ? ` · Refund ${formatCurrency(Number(dispute.refundRecord.amount))} (${dispute.refundRecord.status})` : ""}</p>)}
          {order.stripeDisputes.map((dispute) => <p key={dispute.stripeDisputeId}>Payment dispute: {dispute.status.replaceAll("_", " ")} · {dispute.reason.replaceAll("_", " ")}</p>)}
          {order.paypalDisputes.map((dispute) => <p key={dispute.paypalDisputeId}>{dispute.provider === "VENMO" ? "Venmo" : "PayPal"} dispute: {dispute.status.replaceAll("_", " ").toLowerCase()}{dispute.reason ? ` · ${dispute.reason.replaceAll("_", " ").toLowerCase()}` : ""}{dispute.outcome ? ` · ${dispute.outcome.replaceAll("_", " ").toLowerCase()}` : ""}</p>)}
          {order.returnCases.map((item) => <p key={item.id}>{item.requestType === "RETURN" ? "Return" : "Replacement"}: {item.status.replaceAll("_", " ")}{item.replacementTrackingNumber ? ` · Tracking ${item.replacementTrackingNumber}` : ""} · {item.refunds.map((refund) => `${formatCurrency(Number(refund.amount))} ${refund.status}`).join(", ")}</p>)}
          {order.items.map((item) => <div key={item.id} className="order-item-return">
            <span>{item.quantity} × {item.productName}{item.product.sku ? ` (SKU: ${item.product.sku})` : ""}</span>
            {order.status === "RETURN_WINDOW_ACTIVE" && order.returnWindowEndsAt && order.returnWindowEndsAt > new Date() && <ReturnRequestForm orderId={order.id} orderItemId={item.id} quantity={item.quantity} />}
          </div>)}
        </div>
      </article>)}</div>}
  </main>;
}
