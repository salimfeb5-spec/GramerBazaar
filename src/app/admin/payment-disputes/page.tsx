import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { getT } from "@/lib/i18n/server";
import type { Translate } from "@/lib/i18n/translate";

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

function date(t: Translate, value: Date | null) {
  return value ? t.date(value, { dateStyle: "medium", timeStyle: "short" }) : "—";
}

export default async function AdminPaymentDisputesPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const t = await getT();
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Payment disputes")}</h1>
    <PortalNavigation type="admin" />
    <div className="portal-grid">
      <article className="portal-card"><p>{t("Open disputes (payouts frozen)")}</p><strong>{t.num(openCount)}</strong></article>
      <article className="portal-card"><p>{t("Amount under dispute")}</p><strong>{t.money(openAmount)}</strong></article>
      <article className="portal-card"><p>{t("Reversed (PayPal / Venmo)")}</p><strong>{t.money(reversedTotal)}</strong></article>
      <article className="portal-card"><p>{t("Vendor recovery created")}</p><strong>{t.money(recoveryTotal)}</strong></article>
    </div>
    <p style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <Link className={filter ? "button-outline" : "button-primary"} href="/admin/payment-disputes">{t("All")}</Link>
      <Link className={filter === "open" ? "button-primary" : "button-outline"} href="/admin/payment-disputes?filter=open">{t("Open")}</Link>
      <Link className={filter === "resolved" ? "button-primary" : "button-outline"} href="/admin/payment-disputes?filter=resolved">{t("Resolved")}</Link>
    </p>
    <section className="portal-card" style={{ overflowX: "auto" }} aria-label={t("Disputes")}>
      <h2>{t("Disputes")}</h2>
      {!shown.length ? <p>{t("No disputes.")}</p> : <table className="admin-payments-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}>
          <th scope="col">{t("Dispute ID")}</th><th scope="col">{t("Order")}</th><th scope="col">{t("Provider")}</th><th scope="col">{t("Amount")}</th>
          <th scope="col">{t("Status")}</th><th scope="col">{t("Outcome")}</th><th scope="col">{t("Created")}</th><th scope="col">{t("Resolved")}</th>
        </tr></thead>
        <tbody>{shown.map((row) => <tr key={row.key} style={{ borderTop: "1px solid #e2e8e4" }}>
          <td><code style={{ wordBreak: "break-all" }}>{row.disputeId}</code>{row.reason ? <><br /><small>{t.status(row.reason, row.reason.replaceAll("_", " ").toLowerCase())}</small></> : null}</td>
          <td>{row.orderNumber ?? <em>{t("No matching order")}</em>}<br /><small><code>{row.orderId ?? "—"}</code></small></td>
          <td>{row.provider}</td>
          <td>{row.currency} {t.digits(row.amount.toFixed(2))}</td>
          <td><strong>{t.status(row.status, row.status.replaceAll("_", " "))}</strong>{row.open ? <><br /><small>{t("Payouts frozen")}</small></> : null}</td>
          <td>{row.outcome?.replaceAll("_", " ") ?? "—"}</td>
          <td>{date(t, row.createdAt)}</td>
          <td>{date(t, row.resolvedAt)}</td>
        </tr>)}</tbody>
      </table>}
    </section>
    <section className="portal-card" style={{ overflowX: "auto", marginTop: 14 }} aria-label={t("Payment reversals")}>
      <h2>{t("Payment reversals")}</h2>
      {!reversals.length ? <p>{t("No PayPal/Venmo reversals.")}</p> : <table className="admin-payments-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}>
          <th scope="col">{t("Reference")}</th><th scope="col">{t("Order")}</th><th scope="col">{t("Source")}</th><th scope="col">{t("Requested")}</th><th scope="col">{t("Applied")}</th>
          <th scope="col">{t("Vendor / commission / affiliate / shipping")}</th><th scope="col">{t("Recovery")}</th><th scope="col">{t("Status")}</th><th scope="col">{t("Settled")}</th>
        </tr></thead>
        <tbody>{reversals.map((reversal) => <tr key={reversal.id} style={{ borderTop: "1px solid #e2e8e4" }}>
          <td><code style={{ wordBreak: "break-all" }}>{reversal.providerReference}</code></td>
          <td>{reversal.order.orderNumber}</td>
          <td>{reversal.source.replaceAll("_", " ")} ({reversal.provider})</td>
          <td>{t.money(Number(reversal.requestedAmount))}</td>
          <td>{t.money(Number(reversal.amount))}</td>
          <td>{[reversal.vendorAmount, reversal.commissionAmount, reversal.affiliateAmount, reversal.shippingAmount].map((value) => Number(value).toFixed(2)).join(" / ")}
            {reversal.allocations.length > 0 && <details><summary>{t("Per item")}</summary>{reversal.allocations.map((allocation) => <p key={allocation.id} style={{ margin: 0 }}>
              {allocation.orderItem.productName} ({allocation.orderItem.vendor?.name ?? t("Marketplace")}{t("): vendor")}{" "}{t.digits(Number(allocation.vendorAmount).toFixed(2))}{" "}{t("· commission")}{" "}{t.digits(Number(allocation.commissionAmount).toFixed(2))}{" "}{t("· affiliate")}{" "}{t.digits(Number(allocation.affiliateAmount).toFixed(2))}{" "}{t("· payout")}{" "}{allocation.payoutStatus ?? "—"}
            </p>)}</details>}
          </td>
          <td>{t.money(reversal.allocations.reduce((sum, allocation) => sum + Number(allocation.recoveryAmount), 0))}</td>
          <td>{t.status(reversal.status, reversal.status.replaceAll("_", " "))}</td>
          <td>{date(t, reversal.settledAt)}</td>
        </tr>)}</tbody>
      </table>}
    </section>
    <section className="portal-card" style={{ marginTop: 14 }} aria-label={t("Audit history")}>
      <h2>{t("Audit history")}</h2>
      {!audits.length ? <p>{t("No events yet.")}</p> : <details open>
        <summary>{t("Latest")}{" "}{t.num(audits.length)}{" "}{t("events")}</summary>
        {audits.map((audit) => <p key={audit.id} style={{ margin: "6px 0", fontSize: 13 }}>
          {date(t, audit.createdAt)} · <strong>{audit.action.replaceAll("_", " ")}</strong>{audit.order ? ` · ${audit.order.orderNumber}` : ""}
          {audit.details ? <> · <code style={{ wordBreak: "break-all" }}>{JSON.stringify(audit.details)}</code></> : null}
        </p>)}
      </details>}
    </section>
  </main>;
}
