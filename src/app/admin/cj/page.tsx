import Link from "next/link";
import { requireAdmin } from "@/lib/portal-access";
import { PortalNavigation } from "@/components/PortalNavigation";
import { CjAdminNav } from "@/components/CjAdminNav";
import { CjEmergencySwitch, CjManualControls, CjWebhookRegister } from "@/components/CjOperations";
import { prisma } from "@/lib/prisma";
import { getCjOverview } from "@/lib/cj/service";
import { cjHealthAlerts } from "@/lib/cj/runtime";
import { cjOrderSandbox } from "@/lib/cj/orders";
import { cjProfitReport } from "@/lib/cj/reports";
import { fmtEt, usd } from "@/lib/cj/labels";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const tokenLabels = { MISSING: "No token", VALID: "Valid", REFRESH_DUE: "Refresh due (auto-refreshes on next use)", EXPIRED: "Expired (auto-refreshes on next use)" } as const;

export default async function CjDashboardPage() {
  const t = await getT();
  await requireAdmin();
  let data;
  try {
    const now = new Date();
    const [overview, connection, importedProducts, ordersByStatus, jobsByStatus, errorLogs, syncLogs, usStock, lastSync, importLogs, failedImports, alerts, month] = await Promise.all([
      getCjOverview(),
      prisma.cjConnection.findUnique({ where: { id: "default" }, select: { emergencyStop: true, emergencyStopAt: true, emergencyStopReason: true, lastCronAt: true, lastWebhookAt: true, lastWorkerRunAt: true } }),
      prisma.cjProductLink.count(),
      prisma.cjOrder.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.cjJob.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.cjLog.findMany({ where: { level: "ERROR" }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, kind: true, message: true, createdAt: true } }),
      prisma.cjLog.findMany({ where: { level: { not: "ERROR" }, kind: { in: ["INVENTORY_SYNC", "PRODUCT_SYNC", "ORDER", "TRACKING", "CRON", "WEBHOOK", "PAYMENT"] } }, orderBy: { createdAt: "desc" }, take: 12, select: { id: true, kind: true, level: true, message: true, createdAt: true } }),
      prisma.cjProductLink.aggregate({ _sum: { usStockTotal: true } }),
      prisma.cjProductLink.aggregate({ _max: { lastSyncedAt: true } }),
      prisma.cjLog.findMany({ where: { kind: "IMPORT", level: { not: "ERROR" } }, orderBy: { createdAt: "desc" }, take: 8, select: { id: true, level: true, message: true, createdAt: true } }),
      prisma.cjLog.findMany({ where: { kind: "IMPORT", level: "ERROR" }, orderBy: { createdAt: "desc" }, take: 8, select: { id: true, message: true, createdAt: true } }),
      cjHealthAlerts(now),
      cjProfitReport(prisma, { from: new Date(now.getTime() - 30 * 86_400_000), to: now })
    ]);
    data = { overview, connection, importedProducts, ordersByStatus, jobsByStatus, errorLogs, syncLogs, usStock: usStock._sum.usStockTotal ?? 0, lastSync: lastSync._max.lastSyncedAt, importLogs, failedImports, alerts, month };
  } catch {
    return <main className="subpage"><h1>{t("CJ Integration")}</h1><p className="form-error" role="alert">{t("The CJ database tables are not available on this environment yet (CJ migrations have not been applied).")}</p></main>;
  }
  const { overview, connection, importedProducts, ordersByStatus, jobsByStatus, errorLogs, syncLogs, usStock, lastSync, importLogs, failedImports, alerts, month } = data;
  const count = (statuses: string[]) => ordersByStatus.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0);
  const jobs = (statuses: string[]) => jobsByStatus.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0);
  const sandbox = cjOrderSandbox();
  const running = overview.status === "CONNECTED" && overview.enabled && !overview.disabledByEnv && !connection?.emergencyStop;
  const log = (rows: Array<{ id: string; createdAt: Date; message: string; kind?: string; level?: string }>, empty: string) => rows.length
    ? <table className="admin-payments-table"><thead><tr><th>{t("When")}</th><th>{t("Type")}</th><th>{t("Message")}</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td>{fmtEt(row.createdAt)}</td><td>{row.kind ?? t("IMPORT")}{row.level && row.level !== "INFO" ? ` · ${row.level}` : ""}</td><td>{row.message}</td></tr>)}</tbody></table>
    : <p>{empty}</p>;
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · Backend fulfillment")}</span>
    <h1>{t("CJ Integration")}</h1>
    <p className="subpage-lead">{t("Admin-only. Customers never see CJ: products, checkout, payment and tracking stay on GramerBazaar. CJ orders are created automatically after payment and paid only when an admin clicks")}{" "}<strong>{t("Pay CJ Order")}</strong>.</p>
    <PortalNavigation type="admin" />
    <CjAdminNav current="/admin/cj" />

    <section aria-labelledby="cj-health">
      <h2 id="cj-health">{t("Connection status & health")}</h2>
      <section className="portal-stat">
        <div className="stat-box"><strong style={{ color: running ? "#067647" : "#b42318" }}>{running ? t("Running") : connection?.emergencyStop ? t("EMERGENCY STOP") : t("Not running")}</strong><span>{overview.status === "CONNECTED" ? t("Connected") : overview.status === "ERROR" ? t("Connection error") : t("Not connected")}{" "}{t("· module")}{" "}{overview.enabled && !overview.disabledByEnv ? t("on") : t("off")}{overview.disabledByEnv ? t(" (server env)") : ""}</span></div>
        <div className="stat-box"><strong>{t(tokenLabels[overview.tokenHealth])}</strong><span>{t("Access token · expires")}{" "}{fmtEt(overview.accessTokenExpiresAt)}</span></div>
        <div className="stat-box"><strong>{sandbox ? t("Sandbox") : t("LIVE")}</strong><span>{t("CJ order mode")}{sandbox ? t(" (orders are simulated; set CJ_ORDER_SANDBOX=false on production to go live)") : t(" — real CJ orders")}</span></div>
        <div className="stat-box"><strong>{fmtEt(connection?.lastCronAt)}</strong><span>{t("Last scheduled sync")}</span></div>
        <div className="stat-box"><strong>{fmtEt(connection?.lastWebhookAt)}</strong><span>{t("Last CJ webhook")}</span></div>
        <div className="stat-box"><strong>{t.num(jobs(["PENDING", "RUNNING"]))} / <span style={{ color: jobs(["DEAD"]) ? "#b42318" : undefined }}>{t.num(jobs(["DEAD", "FAILED"]))}</span></strong><span>{t("Jobs queued / failed ·")}{" "}<Link href="/admin/cj/jobs">{t("Jobs & sync")}</Link></span></div>
      </section>
      {alerts.length ? <ul className="form-error" role="alert">{alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul> : <p>{t("No alerts.")}</p>}
      {overview.lastError && <p className="form-error">{t("Last connection error:")}{" "}{overview.lastError}</p>}
    </section>

    <section aria-labelledby="cj-orders">
      <h2 id="cj-orders">{t("Orders")}</h2>
      <section className="portal-stat">
        <div className="stat-box"><strong>{t.num(count(["CREATED"]))}</strong><span><Link href="/admin/cj/orders?status=approval">{t("Awaiting approval")}</Link></span></div>
        <div className="stat-box"><strong>{t.num(count(["APPROVED"]))}</strong><span><Link href="/admin/cj/orders?status=pay">{t("Ready to pay")}</Link></span></div>
        <div className="stat-box"><strong style={{ color: count(["NEEDS_ATTENTION", "PAY_UNCONFIRMED", "PAYING"]) ? "#b42318" : undefined }}>{t.num(count(["NEEDS_ATTENTION", "PAY_UNCONFIRMED", "PAYING"]))}</strong><span><Link href="/admin/cj/orders?status=failed">{t("Failed / needs attention")}</Link></span></div>
        <div className="stat-box"><strong>{t.num(count(["QUEUED", "CREATING"]))}</strong><span><Link href="/admin/cj/orders?status=queued">{t("Queued for CJ")}</Link></span></div>
        <div className="stat-box"><strong>{t.num(count(["PAID", "PROCESSING"]))} / {t.num(count(["SHIPPED"]))}</strong><span>{t("Paid / shipped")}</span></div>
        <div className="stat-box"><strong>{usd(month.profit)}</strong><span><Link href="/admin/cj/reports">{t("Profit, last 30 days")}</Link> · {t.num(month.orders)}{" "}{t("orders ·")}{" "}{usd(month.revenue)}{" "}{t("revenue")}</span></div>
      </section>
    </section>

    <section aria-labelledby="cj-catalog">
      <h2 id="cj-catalog">{t("Catalog")}</h2>
      <section className="portal-stat">
        <div className="stat-box"><strong>{t.num(importedProducts)}</strong><span><Link href="/admin/cj/products">{t("Imported products")}</Link></span></div>
        <div className="stat-box"><strong>{t.num(usStock)}</strong><span>{t("USA inventory (units)")}</span></div>
        <div className="stat-box"><strong>{lastSync ? fmtEt(lastSync) : t("Never")}</strong><span>{t("Last product sync")}</span></div>
        <div className="stat-box"><strong>{t.num(overview.markupPercent)}%</strong><span>{t("Markup ·")}{" "}<Link href="/admin/cj/settings">{t("Settings")}</Link></span></div>
      </section>
    </section>

    <section aria-labelledby="cj-emergency"><h2 id="cj-emergency">{t("Emergency Disable Switch")}</h2>
      <CjEmergencySwitch active={Boolean(connection?.emergencyStop)} reason={connection?.emergencyStopReason ?? null} since={connection?.emergencyStopAt ? fmtEt(connection.emergencyStopAt) : null} />
    </section>
    <section aria-labelledby="cj-manual"><h2 id="cj-manual">{t("Manual controls")}</h2>
      <CjManualControls />
      <div style={{ marginTop: 12 }}><CjWebhookRegister registeredAt={overview.webhooksRegisteredAt ? fmtEt(overview.webhooksRegisteredAt) : null} /></div>
    </section>

    <section aria-labelledby="cj-errors"><h2 id="cj-errors">{t("Error logs")}</h2>{log(errorLogs, "No errors.")}<p><Link href="/admin/cj/logs?level=ERROR">{t("All error logs")}</Link></p></section>
    <section aria-labelledby="cj-sync-logs"><h2 id="cj-sync-logs">{t("Sync logs")}</h2>{log(syncLogs, "No activity yet.")}<p><Link href="/admin/cj/logs">{t("All logs")}</Link></p></section>
    <section aria-labelledby="cj-import-logs"><h2 id="cj-import-logs">{t("Import logs")}</h2>{log(importLogs, "No imports yet.")}</section>
    <section aria-labelledby="cj-failed-imports"><h2 id="cj-failed-imports">{t("Failed imports")}</h2>{log(failedImports, "No failed imports.")}</section>
  </main>;
}
