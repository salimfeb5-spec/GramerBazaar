import Link from "next/link";
import { requireAdmin } from "@/lib/portal-access";
import { PortalNavigation } from "@/components/PortalNavigation";
import { CjAdminNav } from "@/components/CjAdminNav";
import { prisma } from "@/lib/prisma";
import { cjProfitReport, parseReportRange } from "@/lib/cj/reports";
import { usd } from "@/lib/cj/labels";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function CjReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; sandbox?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const params = await searchParams;
  const range = parseReportRange(params);
  const includeSandbox = params.sandbox === "1";
  const report = await cjProfitReport(prisma, { ...range, includeSandbox });
  const from = range.from.toISOString().slice(0, 10);
  const to = new Date(range.to.getTime() - 86_400_000).toISOString().slice(0, 10);
  const exportHref = `/api/admin/cj/reports/export?from=${from}&to=${to}${includeSandbox ? "&sandbox=1" : ""}`;
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · CJ Integration")}</span>
    <h1>{t("Profit reports")}</h1>
    <p className="subpage-lead">{t("CJ orders paid in the period. Revenue = what customers paid for CJ items (shipping included in price). Cost = CJ product + postage charge. Payment-processor fees are not deducted.")}</p>
    <PortalNavigation type="admin" />
    <CjAdminNav current="/admin/cj/reports" />
    <form method="get" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginBottom: 12 }}>
      <label>{t("From")}{" "}<input type="date" name="from" defaultValue={from} /></label>
      <label>{t("To")}{" "}<input type="date" name="to" defaultValue={to} /></label>
      <label><input type="checkbox" name="sandbox" value="1" defaultChecked={includeSandbox} />{" "}{t("Include sandbox orders")}</label>
      <button type="submit" className="button-primary">{t("Show")}</button>
      <Link className="button-outline" href={exportHref}>{t("Export CSV")}</Link>
    </form>
    <section className="portal-stat">
      <div className="stat-box"><strong>{t.num(report.orders)}</strong><span>{t("Orders paid to CJ")}</span></div>
      <div className="stat-box"><strong>{usd(report.revenue)}</strong><span>{t("Revenue (customers paid)")}</span></div>
      <div className="stat-box"><strong>{usd(report.cost)}</strong><span>{t("CJ cost")}</span></div>
      <div className="stat-box"><strong style={{ color: report.profit < 0 ? "#b42318" : undefined }}>{usd(report.profit)}</strong><span>{t("Gross profit")}{report.marginPercent !== null ? ` · ${report.marginPercent}%` : ""}</span></div>
      <div className="stat-box"><strong style={{ color: report.lossOrders ? "#b42318" : undefined }}>{t.num(report.lossOrders)}</strong><span>{t("Orders at a loss")}</span></div>
      <div className="stat-box"><strong>{usd(report.awaitingPayment.cjCost)}</strong><span>{t.num(report.awaitingPayment.orders)}{" "}{t("order(s) not yet paid to CJ")}</span></div>
    </section>
    <h2>{t("By day")}</h2>
    {report.byDay.length ? <table className="admin-payments-table"><thead><tr><th>{t("Day (UTC)")}</th><th>{t("Orders")}</th><th>{t("Revenue")}</th><th>{t("CJ cost")}</th><th>{t("Profit")}</th></tr></thead><tbody>
      {report.byDay.map((day) => <tr key={day.day}><td>{day.day}</td><td>{t.num(day.orders)}</td><td>{usd(day.revenue)}</td><td>{usd(day.cost)}</td><td style={{ color: day.profit < 0 ? "#b42318" : undefined }}>{usd(day.profit)}</td></tr>)}
    </tbody></table> : <p>{t("No paid CJ orders in this period.")}</p>}
    {report.refundedAfterPaying.length > 0 && <>
      <h2>{t("Refunded to the customer after CJ was paid")}</h2>
      <p>{t("These orders were refunded on GramerBazaar after CJ was paid. Claim a refund or return in CJ where possible.")}</p>
      <table className="admin-payments-table"><thead><tr><th>{t("Order")}</th><th>{t("Customer paid")}</th><th>{t("CJ cost")}</th></tr></thead><tbody>
        {report.refundedAfterPaying.map((row) => <tr key={row.cjOrderRowId}><td><Link href={`/admin/cj/orders/${row.cjOrderRowId}`}>{row.orderNumber}</Link></td><td>{usd(row.customerAmount)}</td><td>{usd(row.cjCost)}</td></tr>)}
      </tbody></table>
    </>}
    <h2>{t("Orders")}</h2>
    {report.detail.length ? <table className="admin-payments-table"><thead><tr><th>{t("Order")}</th><th>{t("Status")}</th><th>{t("Customer paid")}</th><th>{t("CJ cost")}</th><th>{t("Profit")}</th><th>{t("Margin")}</th></tr></thead><tbody>
      {report.detail.map((row) => <tr key={row.cjOrderRowId}><td><Link href={`/admin/cj/orders/${row.cjOrderRowId}`}>{row.orderNumber}</Link>{row.sandbox ? t(" (sandbox)") : ""}</td><td>{t.status(row.status)}</td><td>{usd(row.customerAmount)}</td><td>{usd(row.cjCost)}</td><td style={{ color: row.profit < 0 ? "#b42318" : undefined }}>{usd(row.profit)}</td><td>{row.marginPercent ?? "—"}%</td></tr>)}
    </tbody></table> : <p>{t("No orders.")}</p>}
  </main>;
}
