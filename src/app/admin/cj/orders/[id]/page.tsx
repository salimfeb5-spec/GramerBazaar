import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/portal-access";
import { PortalNavigation } from "@/components/PortalNavigation";
import { CjAdminNav } from "@/components/CjAdminNav";
import { CjOrderActions } from "@/components/CjOperations";
import { prisma } from "@/lib/prisma";
import { CJ_ORDER_STATUS_LABELS, fmtEt, usd } from "@/lib/cj/labels";
import { profitOf } from "@/lib/cj/reports";

export const dynamic = "force-dynamic";

export default async function CjOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const row = await prisma.cjOrder.findUnique({
    where: { id },
    include: { order: { select: { id: true, orderNumber: true, recipientName: true, city: true, state: true, country: true, postalCode: true, paymentStatus: true, status: true, paidAt: true, total: true, items: { select: { id: true, productName: true, quantity: true, unitPrice: true } }, shipments: { select: { id: true, vendorId: true, carrier: true, courierName: true, trackingNumber: true, status: true, shippedAt: true, deliveredAt: true } } } } }
  });
  if (!row) notFound();
  const [logs, jobs] = await Promise.all([
    prisma.cjLog.findMany({ where: { OR: [{ ref: row.id }, { ref: row.orderId }] }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.cjJob.findMany({ where: { OR: [{ dedupeKey: `create-order:${row.id}` }, { dedupeKey: `sync-order:${row.id}` }] }, orderBy: { createdAt: "desc" }, take: 20 })
  ]);
  const lines = (Array.isArray(row.lineItems) ? row.lineItems : []) as Array<{ orderItemId: string; vid: string | null; quantity: number; unitPrice: number; cjUnitCost: number | null; cjUnitCostEstimate: number | null }>;
  const itemName = new Map(row.order.items.map((item) => [item.id, item.productName]));
  const { profit, marginPercent } = profitOf(Number(row.customerAmount), row.cjCost === null ? null : Number(row.cjCost));
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Admin · CJ Integration</span>
    <h1>CJ order · {row.order.orderNumber}</h1>
    <PortalNavigation type="admin" />
    <CjAdminNav current="/admin/cj/orders" />
    <p><Link href="/admin/cj/orders?status=all">← All CJ orders</Link> · <Link href="/admin/orders">Admin orders</Link></p>
    <section className="portal-stat">
      <div className="stat-box"><strong>{CJ_ORDER_STATUS_LABELS[row.status] ?? row.status}</strong><span>Status · CJ: {row.cjStatus ?? "—"}{row.isSandbox ? " · sandbox" : ""}</span></div>
      <div className="stat-box"><strong>{usd(Number(row.customerAmount))}</strong><span>Customer paid (CJ items)</span></div>
      <div className="stat-box"><strong>{usd(row.cjCost === null ? null : Number(row.cjCost))}</strong><span>CJ cost · products {usd(row.productCost === null ? null : Number(row.productCost))} + shipping {usd(row.shippingCost === null ? null : Number(row.shippingCost))}{row.cjCost === null ? ` · estimate ${usd(row.estimatedCost === null ? null : Number(row.estimatedCost))}` : ""}</span></div>
      <div className="stat-box"><strong style={{ color: profit !== null && profit < 0 ? "#b42318" : undefined }}>{usd(profit)}</strong><span>Gross profit{marginPercent !== null ? ` · ${marginPercent}% margin` : ""}</span></div>
    </section>
    {row.attentionReason && <p className="form-error" role="alert">{row.attentionReason}</p>}
    {row.lastError && row.lastError !== row.attentionReason && <p className="form-error">Last error: {row.lastError}</p>}
    <CjOrderActions row={{ id: row.id, status: row.status, orderNumber: row.order.orderNumber, cjOrderId: row.cjOrderId, cjCost: row.cjCost === null ? null : Number(row.cjCost), customerAmount: Number(row.customerAmount), isSandbox: row.isSandbox }} />
    <h2>Details</h2>
    <table className="admin-payments-table"><tbody>
      <tr><th>CJ order ID</th><td>{row.cjOrderId ?? "—"}{row.shipmentOrderId ? ` · shipment order ${row.shipmentOrderId}` : ""}</td></tr>
      <tr><th>Customer</th><td>{row.order.recipientName} · {row.order.city}, {row.order.state} {row.order.postalCode} · {row.order.country}</td></tr>
      <tr><th>Customer order</th><td>{row.order.paymentStatus} / {row.order.status} · paid {fmtEt(row.order.paidAt)} · total {usd(Number(row.order.total))}</td></tr>
      <tr><th>Shipping method (CJ)</th><td>{row.logisticName ?? "—"}</td></tr>
      <tr><th>Tracking (customer sees)</th><td>{row.trackingNumber ? `${row.carrier === "OTHER" || !row.carrier ? "Standard Shipping" : row.carrier} ${row.trackingNumber}` : "—"}</td></tr>
      <tr><th>Tracking (CJ raw, admin only)</th><td>{[row.trackingProvider, row.lastMileCarrier].filter(Boolean).join(" · ") || "—"}</td></tr>
      <tr><th>Timeline</th><td>Created {fmtEt(row.createdAt)} · approved {fmtEt(row.approvedAt)} · paid {fmtEt(row.paidAt)} · shipped {fmtEt(row.shippedAt)} · delivered {fmtEt(row.deliveredAt)}{row.cancelledAt ? ` · cancelled ${fmtEt(row.cancelledAt)}` : ""}</td></tr>
      <tr><th>Last sync</th><td>{fmtEt(row.lastSyncedAt)} · creation attempts {row.attempts}</td></tr>
    </tbody></table>
    <h2>Lines sent to CJ</h2>
    <table className="admin-payments-table"><thead><tr><th>Item</th><th>CJ variant</th><th>Qty</th><th>Customer unit price</th><th>CJ unit cost</th></tr></thead><tbody>
      {lines.map((line) => <tr key={line.orderItemId}><td>{itemName.get(line.orderItemId) ?? line.orderItemId}</td><td>{line.vid ?? <span className="form-error">not linked</span>}</td><td>{line.quantity}</td><td>{usd(line.unitPrice)}</td><td>{usd(line.cjUnitCost ?? line.cjUnitCostEstimate)}{line.cjUnitCost === null ? " (est.)" : ""}</td></tr>)}
    </tbody></table>
    <h2>Shipments (customer view)</h2>
    {row.order.shipments.length ? <table className="admin-payments-table"><thead><tr><th>Carrier</th><th>Tracking</th><th>Status</th><th>Shipped</th><th>Delivered</th></tr></thead><tbody>
      {row.order.shipments.map((shipment) => <tr key={shipment.id}><td>{shipment.courierName ?? shipment.carrier}</td><td>{shipment.trackingNumber ?? "—"}</td><td>{shipment.status}</td><td>{fmtEt(shipment.shippedAt)}</td><td>{fmtEt(shipment.deliveredAt)}</td></tr>)}
    </tbody></table> : <p>No shipment yet.</p>}
    <h2>Jobs</h2>
    {jobs.length ? <table className="admin-payments-table"><thead><tr><th>Job</th><th>Status</th><th>Attempts</th><th>Last error</th><th>Updated</th></tr></thead><tbody>
      {jobs.map((job) => <tr key={job.id}><td>{job.type}</td><td>{job.status}</td><td>{job.attempts}/{job.maxAttempts}</td><td>{job.lastError ?? "—"}</td><td>{fmtEt(job.updatedAt)}</td></tr>)}
    </tbody></table> : <p>No jobs.</p>}
    <h2>Audit & activity log</h2>
    {logs.length ? <table className="admin-payments-table"><thead><tr><th>When</th><th>Type</th><th>Level</th><th>Message</th><th>By</th></tr></thead><tbody>
      {logs.map((log) => <tr key={log.id}><td>{fmtEt(log.createdAt)}</td><td>{log.kind}</td><td>{log.level}</td><td>{log.message}</td><td>{log.actorId ? "admin" : "system"}</td></tr>)}
    </tbody></table> : <p>No activity.</p>}
  </main>;
}
