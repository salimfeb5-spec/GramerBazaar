import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { PortalNavigation } from "@/components/PortalNavigation";
import { AdminPayoutApproval } from "@/components/AdminPayoutApproval";
import { PayoutSettingsForm } from "@/components/PayoutSettingsForm";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { paymentStatusLabel } from "@/lib/payment-methods";
import { getPayoutSettings, holdCutoff, paymentDetailLabel, payoutStatusLabel } from "@/lib/payout-management";
import { payoutMethodLabels, payoutProviderLabels, resolvePayoutRoute } from "@/lib/payout-routing";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { getT } from "@/lib/i18n/server";
import type { Translate } from "@/lib/i18n/translate";

export const dynamic = "force-dynamic";

const FILTERS = {
  awaiting: { label: "Awaiting admin release", where: { status: { in: ["READY", "FAILED"] } } },
  held: { label: "Payment received (held)", where: { status: { in: ["HELD", "PENDING", "WALLET_ERROR"] } } },
  paid: { label: "Paid to vendor", where: { status: { in: ["TRANSFERRED", "PARTIALLY_REVERSED", "REVERSED"] } } },
  all: { label: "All", where: {} }
} satisfies Record<string, { label: string; where: Prisma.VendorPayoutWhereInput }>;
type FilterKey = keyof typeof FILTERS;

function date(t: Translate, value: Date | null | undefined) {
  return value ? t.date(value, { month: "short", day: "numeric", year: "numeric" }) : "—";
}

export default async function PayoutManagementPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const t = await getT();
  await requireAdmin({ owner: true });
  const { filter: rawFilter } = await searchParams;
  const filter: FilterKey = rawFilter && rawFilter in FILTERS ? rawFilter as FilterKey : "awaiting";
  const settings = await getPayoutSettings();
  const cutoff = holdCutoff(settings);
  const [payouts, totals, commission, logs] = await Promise.all([
    prisma.vendorPayout.findMany({
      where: FILTERS[filter].where,
      include: {
        order: {
          select: {
            id: true, orderNumber: true, status: true, paymentStatus: true, paymentMethod: true, paymentMethodDetail: true, paymentProvider: true,
            paidAt: true, createdAt: true, returnWindowEndsAt: true, currency: true,
            user: { select: { name: true, email: true } },
            stripeDisputes: { where: { status: { in: ["needs_response", "under_review", "warning_needs_response", "warning_under_review"] } }, select: { id: true } },
            paypalDisputes: { where: { status: { not: "RESOLVED" } }, select: { id: true } }
          }
        },
        vendor: { select: { name: true, stripeAccountId: true, paypalEmail: true, venmoUsername: true, payoutMethod: true } },
        earning: true
      },
      orderBy: [{ createdAt: "desc" }],
      take: 200
    }),
    prisma.vendorPayout.groupBy({ by: ["status"], _sum: { amount: true }, _count: { _all: true } }),
    prisma.commissionRecord.aggregate({ _sum: { amount: true } }),
    prisma.payoutLog.findMany({ orderBy: { createdAt: "desc" }, take: 40, include: { order: { select: { orderNumber: true } }, vendor: { select: { name: true } } } })
  ]);
  const sum = (statuses: string[]) => totals.filter((row) => statuses.includes(row.status)).reduce((total, row) => total + Number(row._sum.amount ?? 0), 0);
  const count = (statuses: string[]) => totals.filter((row) => statuses.includes(row.status)).reduce((total, row) => total + row._count._all, 0);

  function holdReason(payout: (typeof payouts)[number]) {
    const order = payout.order;
    if (order.stripeDisputes.length || order.paypalDisputes.length) return "Frozen: open payment dispute";
    if (payout.status === "HELD") {
      const paid = order.paidAt ?? order.createdAt;
      const holdEnds = new Date(paid.getTime() + settings.holdDays * 86400000);
      if (["PAID", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "DELIVERY_PENDING_CONFIRMATION"].includes(order.status)) return "Waiting for delivery confirmation";
      if (order.status === "RETURN_WINDOW_ACTIVE") return `Return window ends ${date(t, order.returnWindowEndsAt)}${holdEnds > (order.returnWindowEndsAt ?? holdEnds) ? ` · hold until ${date(t, holdEnds)}` : ""}`;
      return `Hold until ${date(t, holdEnds)}`;
    }
    if (payout.status === "FAILED") return payout.failureReason ?? "Last release failed";
    return null;
  }

  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Payout management")}</h1>
    <PortalNavigation type="admin" />
    <p className="subpage-lead">{t("GramerBazaar receives every customer payment (card, Apple Pay, Google Pay, PayPal, Venmo, Pay Later) and keeps the commission. Vendor earnings (products − commission − affiliate + shipping collected) are released here on the processor that collected the payment: card orders through Stripe Connect, PayPal / Venmo / Pay Later orders through PayPal Payouts. PayPal checkout is offered only for vendors with a verified PayPal account.")}</p>
    <div className="portal-grid">
      <article className="portal-card"><p>{t("Awaiting admin release (")}{t.num(count(["READY", "FAILED"]))})</p><strong>{t.money(sum(["READY", "FAILED"]))}</strong></article>
      <article className="portal-card"><p>{t("Payment received, held (")}{t.num(count(["HELD"]))})</p><strong>{t.money(sum(["HELD"]))}</strong></article>
      <article className="portal-card"><p>{t("Paid to vendors (")}{t.num(count(["TRANSFERRED"]))})</p><strong>{t.money(sum(["TRANSFERRED"]))}</strong></article>
      <article className="portal-card"><p>{t("Commission earned")}</p><strong>{t.money(Number(commission._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Payout mode")}</p><strong>{settings.autoRelease ? t("Automatic Release") : t("Manual Release")}</strong></article>
    </div>

    <div style={{ margin: "18px 0" }}><PayoutSettingsForm settings={settings} /></div>

    <nav aria-label={t("Payout filters")} style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
      {(Object.keys(FILTERS) as FilterKey[]).map((key) => <Link key={key} className={key === filter ? "button-primary" : "button-outline"} href={`/admin/payouts?filter=${key}`}>{FILTERS[key].label}</Link>)}
    </nav>

    <section className="portal-card" style={{ overflowX: "auto" }} aria-label={t("Vendor payouts")}>
      {!payouts.length ? <p>{t("No payouts in this view.")}</p> : <table className="admin-payments-table payout-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}>
          <th scope="col">{t("Order #")}</th><th scope="col">{t("Customer")}</th><th scope="col">{t("Vendor")}</th>
          <th scope="col">{t("Gross")}</th><th scope="col">{t("Shipping")}</th><th scope="col">{t("Tax")}</th><th scope="col">{t("Commission")}</th><th scope="col">{t("Affiliate")}</th><th scope="col">{t("Vendor earnings")}</th>
          <th scope="col">{t("Payment method")}</th><th scope="col">{t("Payout method")}</th><th scope="col">{t("Payment status")}</th><th scope="col">{t("Payout status")}</th><th scope="col">{t("Action")}</th>
        </tr></thead>
        <tbody>{payouts.map((payout) => {
          const earning = payout.earning;
          const route = resolvePayoutRoute(payout.vendor, payout.order);
          const reason = holdReason(payout);
          const inFlight = payout.transferStatus === "PROCESSING";
          const releasable = !inFlight && ["READY", "FAILED"].includes(payout.status) && payout.order.status === "PAYOUT_READY" && (payout.order.paidAt ?? payout.order.createdAt) <= cutoff && !payout.order.stripeDisputes.length && !payout.order.paypalDisputes.length;
          return <tr key={payout.id} style={{ borderTop: "1px solid #e2e8e4", verticalAlign: "top" }}>
            <td><strong>{payout.order.orderNumber}</strong><br /><small>{t("Paid")}{" "}{date(t, payout.order.paidAt ?? payout.order.createdAt)}</small></td>
            <td>{payout.order.user.name ?? "—"}<br /><small>{payout.order.user.email}</small></td>
            <td>{payout.vendor.name}{!payout.vendor.stripeAccountId && <><br /><small className="form-error">{t("Stripe Connect not connected")}</small></>}</td>
            <td>{earning ? t.money(Number(earning.grossAmount)) : "—"}</td>
            <td>{earning ? t.money(Number(earning.shippingAmount)) : "—"}</td>
            <td>{earning ? t.money(Number(earning.taxAmount)) : "—"}</td>
            <td>{earning ? <>{t.money(Number(earning.commissionAmount))}<br /><small>{t.digits(Number(earning.commissionRate).toFixed(1))}%</small></> : "—"}</td>
            <td>{earning ? t.money(Number(earning.affiliateAmount)) : "—"}</td>
            <td><strong>{t.money(Number(payout.amount))}</strong>{earning && !earning.netAmount.equals(payout.amount) ? <><br /><small>{t("Earned")}{" "}{t.money(Number(earning.netAmount))}</small></> : null}</td>
            <td>{paymentDetailLabel(payout.order.paymentMethodDetail, payout.order.paymentMethod)}</td>
            <td>{payout.status === "TRANSFERRED" && payout.payoutProvider
              ? <>{t(payoutProviderLabels[payout.payoutProvider])}{payout.payoutMethod && payout.payoutMethod !== "STRIPE" ? <><br /><small>{t(payoutMethodLabels[payout.payoutMethod])}</small></> : null}</>
              : <>{t(payoutProviderLabels[route.payoutProvider])}{route.payoutProvider === "PAYPAL_PAYOUTS" ? <><br /><small>{t(payoutMethodLabels[route.payoutMethod])}</small></> : null}{route.payoutDestination ? null : <><br /><small>{t("not set up")}</small></>}</>}</td>
            <td>{paymentStatusLabel(payout.order)}</td>
            <td><strong>{payoutStatusLabel(payout.status, payout.transferStatus)}</strong>
              {payout.releasedAt && <><br /><small>{t("Released")}{" "}{date(t, payout.releasedAt)}</small></>}
              {payout.payoutTransactionId && <><br /><small><code style={{ wordBreak: "break-all" }}>{payout.payoutTransactionId}</code></small></>}
              {reason && <><br /><small>{reason}</small></>}
            </td>
            <td>{releasable
              ? <AdminPayoutApproval payoutId={payout.id} method={route.payoutMethod} destination={route.payoutDestination} />
              : <small>{inFlight ? `Release in progress (${payout.payoutProvider === "PAYPAL_PAYOUTS" ? "waiting for PayPal confirmation" : "Stripe transfer"})` : "—"}</small>}</td>
          </tr>;
        })}</tbody>
      </table>}
    </section>

    <section className="portal-card" style={{ marginTop: 14 }} aria-label={t("Payout audit log")}>
      <h2>{t("Payout audit log")}</h2>
      {!logs.length ? <p>{t("No payout activity yet.")}</p> : logs.map((log) => <p key={log.id} style={{ margin: "6px 0", fontSize: 13 }}>
        {t.date(log.createdAt, { dateStyle: "short", timeStyle: "medium" })} · <strong>{log.action.replaceAll("_", " ").toLowerCase()}</strong>
        {log.order ? ` · ${log.order.orderNumber}` : ""}{log.vendor ? ` · ${log.vendor.name}` : ""}
        {log.amount ? ` · ${t.money(Number(log.amount))}` : ""}{log.transactionId ? ` · ${log.transactionId}` : ""}
        {log.actorUserId ? t(" · by admin") : log.action.startsWith("AUTO") ? t(" · automatic") : ""}{log.message ? ` — ${log.message}` : ""}
      </p>)}
    </section>
  </main>;
}
