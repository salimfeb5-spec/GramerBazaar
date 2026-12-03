import Link from "next/link";
import { requireAdmin } from "@/lib/portal-access";
import { PortalNavigation } from "@/components/PortalNavigation";
import { CjAdminNav } from "@/components/CjAdminNav";
import { CjOrderActions } from "@/components/CjOperations";
import { prisma } from "@/lib/prisma";
import { CJ_ORDER_FILTERS, CJ_ORDER_STATUS_LABELS, fmtEt, usd } from "@/lib/cj/labels";
import { profitOf } from "@/lib/cj/reports";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function CjOrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const params = await searchParams;
  const filter = CJ_ORDER_FILTERS.find((entry) => entry.key === params.status) ?? CJ_ORDER_FILTERS[0];
  const q = params.q?.trim().slice(0, 60) ?? "";
  const where = {
    ...(filter.statuses.length ? { status: { in: filter.statuses } } : {}),
    ...(q ? { OR: [{ order: { orderNumber: { contains: q, mode: "insensitive" as const } } }, { cjOrderId: { contains: q } }, { order: { recipientName: { contains: q, mode: "insensitive" as const } } }] } : {})
  };
  const [rows, counts] = await Promise.all([
    prisma.cjOrder.findMany({
      where, orderBy: { createdAt: "desc" }, take: 100,
      include: { order: { select: { id: true, orderNumber: true, recipientName: true, paymentStatus: true, status: true, items: { select: { id: true, productName: true, quantity: true } } } } }
    }),
    prisma.cjOrder.groupBy({ by: ["status"], _count: { _all: true } })
  ]);
  const countFor = (statuses: string[]) => statuses.length ? counts.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0) : counts.reduce((sum, row) => sum + row._count._all, 0);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · CJ Integration")}</span>
    <h1>{t("CJ orders")}</h1>
    <p className="subpage-lead">{t("Created in CJ automatically (unpaid) after the customer pays. Nothing is paid to CJ until you click")}{" "}<strong>{t("Approve")}</strong>{" "}{t("and then")}{" "}<strong>{t("Pay CJ Order")}</strong>.</p>
    <PortalNavigation type="admin" />
    <CjAdminNav current="/admin/cj/orders" />
    <nav aria-label={t("Order status")} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
      {CJ_ORDER_FILTERS.map((entry) => <Link key={entry.key} href={`/admin/cj/orders?status=${entry.key}`} className={entry.key === filter.key ? "button-primary" : "button-outline"}>{entry.label} ({t.num(countFor(entry.statuses))})</Link>)}
    </nav>
    <form method="get" style={{ display: "flex", gap: 6, marginBottom: 12 }}>
      <input type="hidden" name="status" value={filter.key} />
      <input name="q" defaultValue={q} placeholder={t("Order number, CJ order ID or customer")} aria-label={t("Search CJ orders")} maxLength={60} />
      <button type="submit" className="button-outline">{t("Search")}</button>
    </form>
    {rows.length ? <div style={{ overflowX: "auto" }}><table className="admin-payments-table">
      <thead><tr><th>{t("Order number")}</th><th>{t("Customer")}</th><th>{t("CJ order ID")}</th><th>{t("Products")}</th><th>{t("Customer paid")}</th><th>{t("CJ cost")}</th><th>{t("Est. profit")}</th><th>{t("Status")}</th><th>{t("Tracking")}</th><th>{t("Actions")}</th></tr></thead>
      <tbody>{rows.map((row) => {
        const cost = row.cjCost === null ? (row.estimatedCost === null ? null : Number(row.estimatedCost)) : Number(row.cjCost);
        const { profit, marginPercent } = profitOf(Number(row.customerAmount), cost);
        const lines = (Array.isArray(row.lineItems) ? row.lineItems : []) as Array<{ orderItemId: string; quantity: number }>;
        const cjItemIds = new Set(lines.map((line) => line.orderItemId));
        const products = row.order.items.filter((item) => cjItemIds.has(item.id));
        return <tr key={row.id}>
          <td><Link href={`/admin/cj/orders/${row.id}`}>{row.order.orderNumber}</Link>{row.isSandbox && <><br /><small>{t("sandbox")}</small></>}</td>
          <td>{row.order.recipientName}</td>
          <td>{row.cjOrderId ?? "—"}</td>
          <td>{products.map((item) => <div key={item.id}>{item.productName} × {t.num(item.quantity)}</div>)}</td>
          <td>{usd(Number(row.customerAmount))}</td>
          <td>{row.cjCost === null ? <>{usd(cost)}{cost !== null && <small>{" "}{t("(estimate)")}</small>}</> : usd(cost)}</td>
          <td style={{ color: profit !== null && profit < 0 ? "#b42318" : undefined }}>{usd(profit)}{marginPercent !== null && <small> ({t.num(marginPercent)}%)</small>}</td>
          <td>{CJ_ORDER_STATUS_LABELS[row.status] ?? row.status}{row.cjStatus && <><br /><small>{t("CJ:")}{" "}{row.cjStatus}</small></>}{row.attentionReason && <><br /><small className="form-error">{row.attentionReason}</small></>}{row.order.paymentStatus !== "PAID" && <><br /><small className="form-error">{t("Customer order")}{" "}{row.order.paymentStatus.toLowerCase()}</small></>}</td>
          <td>{row.trackingNumber ? <>{row.carrier === "OTHER" || !row.carrier ? t("Standard Shipping") : row.carrier}<br /><small>{row.trackingNumber}</small></> : "—"}</td>
          <td><CjOrderActions row={{ id: row.id, status: row.status, orderNumber: row.order.orderNumber, cjOrderId: row.cjOrderId, cjCost: row.cjCost === null ? null : Number(row.cjCost), customerAmount: Number(row.customerAmount), isSandbox: row.isSandbox }} /></td>
        </tr>;
      })}</tbody>
    </table></div> : <p>{t("No CJ orders in this view.")}</p>}
    <p><small>{t("Times in Bangladesh time (BST). Last refreshed")}{" "}{fmtEt(new Date())}.</small></p>
  </main>;
}
