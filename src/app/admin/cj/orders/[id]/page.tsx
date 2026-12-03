import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/portal-access";
import { PortalNavigation } from "@/components/PortalNavigation";
import { CjAdminNav } from "@/components/CjAdminNav";
import { CjOrderActions } from "@/components/CjOperations";
import { prisma } from "@/lib/prisma";
import { CJ_ORDER_STATUS_LABELS, fmtEt, usd } from "@/lib/cj/labels";
import { profitOf } from "@/lib/cj/reports";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function CjOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const t = await getT();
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · CJ Integration")}</span>
    <h1>{t("CJ order ·")}{" "}{row.order.orderNumber}</h1>
    <PortalNavigation type="admin" />
    <CjAdminNav current="/admin/cj/orders" />
    <p><Link href="/admin/cj/orders?status=all">{t("← All CJ orders")}</Link> · <Link href="/admin/orders">{t("Admin orders")}</Link></p>
    <section className="portal-stat">
      <div className="stat-box"><strong>{CJ_ORDER_STATUS_LABELS[row.status] ?? row.status}</strong><span>{t("Status · CJ:")}{" "}{row.cjStatus ?? "—"}{row.isSandbox ? t(" · sandbox") : ""}</span></div>
      <div className="stat-box"><strong>{usd(Number(row.customerAmount))}</strong><span>{t("Customer paid (CJ items)")}</span></div>
      <div className="stat-box"><strong>{usd(row.cjCost === null ? null : Number(row.cjCost))}</strong><span>{t("CJ cost · products")}{" "}{usd(row.productCost === null ? null : Number(row.productCost))}{" "}{t("+ shipping")}{" "}{usd(row.shippingCost === null ? null : Number(row.shippingCost))}{row.cjCost === null ? ` · estimate ${usd(row.estimatedCost === null ? null : Number(row.estimatedCost))}` : ""}</span></div>
      <div className="stat-box"><strong style={{ color: profit !== null && profit < 0 ? "#b42318" : undefined }}>{usd(profit)}</strong><span>{t("Gross profit")}{marginPercent !== null ? ` · ${marginPercent}% margin` : ""}</span></div>
    </section>
    {row.attentionReason && <p className="form-error" role="alert">{row.attentionReason}</p>}
    {row.lastError && row.lastError !== row.attentionReason && <p className="form-error">{t("Last error:")}{" "}{row.lastError}</p>}
    <CjOrderActions row={{ id: row.id, status: row.status, orderNumber: row.order.orderNumber, cjOrderId: row.cjOrderId, cjCost: row.cjCost === null ? null : Number(row.cjCost), customerAmount: Number(row.customerAmount), isSandbox: row.isSandbox }} />
    <h2>{t("Details")}</h2>
    <table className="admin-payments-table"><tbody>
      <tr><th>{t("CJ order ID")}</th><td>{row.cjOrderId ?? "—"}{row.shipmentOrderId ? ` · shipment order ${row.shipmentOrderId}` : ""}</td></tr>
      <tr><th>{t("Customer")}</th><td>{row.order.recipientName} · {row.order.city}, {t.status(row.order.state)} {row.order.postalCode} · {row.order.country}</td></tr>
      <tr><th>{t("Customer order")}</th><td>{row.order.paymentStatus} / {t.status(row.order.status)}{" "}{t("· paid")}{" "}{fmtEt(row.order.paidAt)}{" "}{t("· total")}{" "}{usd(Number(row.order.total))}</td></tr>
      <tr><th>{t("Shipping method (CJ)")}</th><td>{row.logisticName ?? "—"}</td></tr>
      <tr><th>{t("Tracking (customer sees)")}</th><td>{row.trackingNumber ? `${row.carrier === "OTHER" || !row.carrier ? "Standard Shipping" : row.carrier} ${row.trackingNumber}` : "—"}</td></tr>
      <tr><th>{t("Tracking (CJ raw, admin only)")}</th><td>{[row.trackingProvider, row.lastMileCarrier].filter(Boolean).join(" · ") || "—"}</td></tr>
      <tr><th>{t("Timeline")}</th><td>{t("Created")}{" "}{fmtEt(row.createdAt)}{" "}{t("· approved")}{" "}{fmtEt(row.approvedAt)}{" "}{t("· paid")}{" "}{fmtEt(row.paidAt)}{" "}{t("· shipped")}{" "}{fmtEt(row.shippedAt)}{" "}{t("· delivered")}{" "}{fmtEt(row.deliveredAt)}{row.cancelledAt ? ` · cancelled ${fmtEt(row.cancelledAt)}` : ""}</td></tr>
      <tr><th>{t("Last sync")}</th><td>{fmtEt(row.lastSyncedAt)}{" "}{t("· creation attempts")}{" "}{t.num(row.attempts)}</td></tr>
    </tbody></table>
    <h2>{t("Lines sent to CJ")}</h2>
    <table className="admin-payments-table"><thead><tr><th>{t("Item")}</th><th>{t("CJ variant")}</th><th>{t("Qty")}</th><th>{t("Customer unit price")}</th><th>{t("CJ unit cost")}</th></tr></thead><tbody>
      {lines.map((line) => <tr key={line.orderItemId}><td>{itemName.get(line.orderItemId) ?? line.orderItemId}</td><td>{line.vid ?? <span className="form-error">{t("not linked")}</span>}</td><td>{t.num(line.quantity)}</td><td>{usd(line.unitPrice)}</td><td>{usd(line.cjUnitCost ?? line.cjUnitCostEstimate)}{line.cjUnitCost === null ? t(" (est.)") : ""}</td></tr>)}
    </tbody></table>
    <h2>{t("Shipments (customer view)")}</h2>
    {row.order.shipments.length ? <table className="admin-payments-table"><thead><tr><th>{t("Carrier")}</th><th>{t("Tracking")}</th><th>{t("Status")}</th><th>{t("Shipped")}</th><th>{t("Delivered")}</th></tr></thead><tbody>
      {row.order.shipments.map((shipment) => <tr key={shipment.id}><td>{shipment.courierName ?? shipment.carrier}</td><td>{shipment.trackingNumber ?? "—"}</td><td>{t.status(shipment.status)}</td><td>{fmtEt(shipment.shippedAt)}</td><td>{fmtEt(shipment.deliveredAt)}</td></tr>)}
    </tbody></table> : <p>{t("No shipment yet.")}</p>}
    <h2>{t("Jobs")}</h2>
    {jobs.length ? <table className="admin-payments-table"><thead><tr><th>{t("Job")}</th><th>{t("Status")}</th><th>{t("Attempts")}</th><th>{t("Last error")}</th><th>{t("Updated")}</th></tr></thead><tbody>
      {jobs.map((job) => <tr key={job.id}><td>{t.status(job.type)}</td><td>{t.status(job.status)}</td><td>{t.num(job.attempts)}/{t.num(job.maxAttempts)}</td><td>{job.lastError ?? "—"}</td><td>{fmtEt(job.updatedAt)}</td></tr>)}
    </tbody></table> : <p>{t("No jobs.")}</p>}
    <h2>{t("Audit & activity log")}</h2>
    {logs.length ? <table className="admin-payments-table"><thead><tr><th>{t("When")}</th><th>{t("Type")}</th><th>{t("Level")}</th><th>{t("Message")}</th><th>{t("By")}</th></tr></thead><tbody>
      {logs.map((log) => <tr key={log.id}><td>{fmtEt(log.createdAt)}</td><td>{t.status(log.kind)}</td><td>{log.level}</td><td>{log.message}</td><td>{log.actorId ? t("admin") : t("system")}</td></tr>)}
    </tbody></table> : <p>{t("No activity.")}</p>}
  </main>;
}
