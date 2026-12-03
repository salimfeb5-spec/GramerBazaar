import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";

export const dynamic = "force-dynamic";

const STRIPE_CLOSED = ["won", "lost", "warning_closed"];

type Row = {
  key: string;
  disputeId: string;
  orderId: string | null;
  orderNumber: string | null;
  provider: string;
  amount: number;
  currency: string;
  status: string;
  outcome: string | null;
  reason: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
  open: boolean;
};

function date(value: Date | null) {
  return value ? value.toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE, dateStyle: "medium", timeStyle: "short" }) : "—";
}

export default async function AdminPaymentDisputesPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  await requireAdmin();
  const { filter } = await searchParams;
  const [paypalDisputes, stripeDisputes, reversals, audits] = await Promise.all([
    prisma.payPalDispute.findMany({ include: { order: { select: { id: true, orderNumber: true } } }, orderBy: { createdAt: "desc" }, take: 300 }),
    prisma.stripeChargeDispute.findMany({ include: { order: { select: { id: true, orderNumber: true } } }, orderBy: { createdAt: "desc" }, take: 300 }),
    prisma.paymentReversal.findMany({
      include: {
        order: { select: { orderNumber: true } },
        dispute: { select: { paypalDisputeId: true } },
        allocations: { include: { orderItem: { select: { productName: true, vendor: { select: { name: true } } } } } }
      },
      orderBy: { createdAt: "desc" },
      take: 200
    }),
    prisma.paymentAuditEvent.findMany({ orderBy: { createdAt: "desc" }, take: 300, include: { order: { select: { orderNumber: true } } } })
  ]);

  const rows: Row[] = [
    ...paypalDisputes.map((dispute) => ({
      key: `pp-${dispute.id}`,
      disputeId: dispute.paypalDisputeId,
      orderId: dispute.order?.id ?? null,
      orderNumber: dispute.order?.orderNumber ?? null,
      provider: dispute.provider === "VENMO" ? "Venmo" : "PayPal",
      amount: Number(dispute.amount),
      currency: dispute.currency,
      status: dispute.status,
      outcome: dispute.outcome,
      reason: dispute.reason,
      createdAt: dispute.paypalCreatedAt ?? dispute.createdAt,
      resolvedAt: dispute.resolvedAt,
      open: dispute.status !== "RESOLVED"
    })),
    ...stripeDisputes.map((dispute) => ({
      key: `st-${dispute.id}`,
      disputeId: dispute.stripeDisputeId,
      orderId: dispute.order?.id ?? null,
      orderNumber: dispute.order?.orderNumber ?? null,
      provider: "Stripe",
      amount: Number(dispute.amount),
      currency: dispute.currency,
      status: dispute.status,
      outcome: STRIPE_CLOSED.includes(dispute.status) ? dispute.status : null,
      reason: dispute.reason,
      createdAt: dispute.createdAt,
      resolvedAt: dispute.closedAt,
      open: !STRIPE_CLOSED.includes(dispute.status)
    }))
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const shown = filter === "open" ? rows.filter((row) => row.open) : filter === "resolved" ? rows.filter((row) => !row.open) : rows;
  const openCount = rows.filter((row) => row.open).length;
  const openAmount = rows.filter((row) => row.open).reduce((sum, row) => sum + row.amount, 0);
  const reversedTotal = reversals.filter((reversal) => reversal.status === "SETTLED").reduce((sum, reversal) => sum + Number(reversal.amount), 0);
  const recoveryTotal = reversals.flatMap((reversal) => reversal.allocations).reduce((sum, allocation) => sum + Number(allocation.recoveryAmount), 0);

  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace operations</span>
    <h1>Payment disputes</h1>
    <PortalNavigation type="admin" />
    <div className="portal-grid">
      <article className="portal-card"><p>Open disputes (payouts frozen)</p><strong>{openCount}</strong></article>
      <article className="portal-card"><p>Amount under dispute</p><strong>{formatCurrency(openAmount)}</strong></article>
      <article className="portal-card"><p>Reversed (PayPal / Venmo)</p><strong>{formatCurrency(reversedTotal)}</strong></article>
      <article className="portal-card"><p>Vendor recovery created</p><strong>{formatCurrency(recoveryTotal)}</strong></article>
    </div>
    <p style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <Link className={filter ? "button-outline" : "button-primary"} href="/admin/payment-disputes">All</Link>
      <Link className={filter === "open" ? "button-primary" : "button-outline"} href="/admin/payment-disputes?filter=open">Open</Link>
      <Link className={filter === "resolved" ? "button-primary" : "button-outline"} href="/admin/payment-disputes?filter=resolved">Resolved</Link>
    </p>
    <section className="portal-card" style={{ overflowX: "auto" }} aria-label="Disputes">
      <h2>Disputes</h2>
      {!shown.length ? <p>No disputes.</p> : <table className="admin-payments-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}>
          <th scope="col">Dispute ID</th><th scope="col">Order</th><th scope="col">Provider</th><th scope="col">Amount</th>
          <th scope="col">Status</th><th scope="col">Outcome</th><th scope="col">Created</th><th scope="col">Resolved</th>
        </tr></thead>
        <tbody>{shown.map((row) => <tr key={row.key} style={{ borderTop: "1px solid #e2e8e4" }}>
          <td><code style={{ wordBreak: "break-all" }}>{row.disputeId}</code>{row.reason ? <><br /><small>{row.reason.replaceAll("_", " ").toLowerCase()}</small></> : null}</td>
          <td>{row.orderNumber ?? <em>No matching order</em>}<br /><small><code>{row.orderId ?? "—"}</code></small></td>
          <td>{row.provider}</td>
          <td>{row.currency} {row.amount.toFixed(2)}</td>
          <td><strong>{row.status.replaceAll("_", " ")}</strong>{row.open ? <><br /><small>Payouts frozen</small></> : null}</td>
          <td>{row.outcome?.replaceAll("_", " ") ?? "—"}</td>
          <td>{date(row.createdAt)}</td>
          <td>{date(row.resolvedAt)}</td>
        </tr>)}</tbody>
      </table>}
    </section>
    <section className="portal-card" style={{ overflowX: "auto", marginTop: 14 }} aria-label="Payment reversals">
      <h2>Payment reversals</h2>
      {!reversals.length ? <p>No PayPal/Venmo reversals.</p> : <table className="admin-payments-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}>
          <th scope="col">Reference</th><th scope="col">Order</th><th scope="col">Source</th><th scope="col">Requested</th><th scope="col">Applied</th>
          <th scope="col">Vendor / commission / affiliate / shipping</th><th scope="col">Recovery</th><th scope="col">Status</th><th scope="col">Settled</th>
        </tr></thead>
        <tbody>{reversals.map((reversal) => <tr key={reversal.id} style={{ borderTop: "1px solid #e2e8e4" }}>
          <td><code style={{ wordBreak: "break-all" }}>{reversal.providerReference}</code></td>
          <td>{reversal.order.orderNumber}</td>
          <td>{reversal.source.replaceAll("_", " ")} ({reversal.provider})</td>
          <td>{formatCurrency(Number(reversal.requestedAmount))}</td>
          <td>{formatCurrency(Number(reversal.amount))}</td>
          <td>{[reversal.vendorAmount, reversal.commissionAmount, reversal.affiliateAmount, reversal.shippingAmount].map((value) => Number(value).toFixed(2)).join(" / ")}
            {reversal.allocations.length > 0 && <details><summary>Per item</summary>{reversal.allocations.map((allocation) => <p key={allocation.id} style={{ margin: 0 }}>
              {allocation.orderItem.productName} ({allocation.orderItem.vendor?.name ?? "Marketplace"}): vendor {Number(allocation.vendorAmount).toFixed(2)} · commission {Number(allocation.commissionAmount).toFixed(2)} · affiliate {Number(allocation.affiliateAmount).toFixed(2)} · payout {allocation.payoutStatus ?? "—"}
            </p>)}</details>}
          </td>
          <td>{formatCurrency(reversal.allocations.reduce((sum, allocation) => sum + Number(allocation.recoveryAmount), 0))}</td>
          <td>{reversal.status.replaceAll("_", " ")}</td>
          <td>{date(reversal.settledAt)}</td>
        </tr>)}</tbody>
      </table>}
    </section>
    <section className="portal-card" style={{ marginTop: 14 }} aria-label="Audit history">
      <h2>Audit history</h2>
      {!audits.length ? <p>No events yet.</p> : <details open>
        <summary>Latest {audits.length} events</summary>
        {audits.map((audit) => <p key={audit.id} style={{ margin: "6px 0", fontSize: 13 }}>
          {date(audit.createdAt)} · <strong>{audit.action.replaceAll("_", " ")}</strong>{audit.order ? ` · ${audit.order.orderNumber}` : ""}
          {audit.details ? <> · <code style={{ wordBreak: "break-all" }}>{JSON.stringify(audit.details)}</code></> : null}
        </p>)}
      </details>}
    </section>
  </main>;
}
