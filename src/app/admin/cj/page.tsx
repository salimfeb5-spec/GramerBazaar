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

export const dynamic = "force-dynamic";

const tokenLabels = { MISSING: "No token", VALID: "Valid", REFRESH_DUE: "Refresh due (auto-refreshes on next use)", EXPIRED: "Expired (auto-refreshes on next use)" } as const;

export default async function CjDashboardPage() {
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
    return <main className="subpage"><h1>CJ Integration</h1><p className="form-error" role="alert">The CJ database tables are not available on this environment yet (CJ migrations have not been applied).</p></main>;
  }
  const { overview, connection, importedProducts, ordersByStatus, jobsByStatus, errorLogs, syncLogs, usStock, lastSync, importLogs, failedImports, alerts, month } = data;
  const count = (statuses: string[]) => ordersByStatus.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0);
  const jobs = (statuses: string[]) => jobsByStatus.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0);
  const sandbox = cjOrderSandbox();
  const running = overview.status === "CONNECTED" && overview.enabled && !overview.disabledByEnv && !connection?.emergencyStop;
  const log = (rows: Array<{ id: string; createdAt: Date; message: string; kind?: string; level?: string }>, empty: string) => rows.length
    ? <table className="admin-payments-table"><thead><tr><th>When</th><th>Type</th><th>Message</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td>{fmtEt(row.createdAt)}</td><td>{row.kind ?? "IMPORT"}{row.level && row.level !== "INFO" ? ` · ${row.level}` : ""}</td><td>{row.message}</td></tr>)}</tbody></table>
    : <p>{empty}</p>;
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Admin · Backend fulfillment</span>
    <h1>CJ Integration</h1>
    <p className="subpage-lead">Admin-only. Customers never see CJ: products, checkout, payment and tracking stay on GramerBazaar. CJ orders are created automatically after payment and paid only when an admin clicks <strong>Pay CJ Order</strong>.</p>
    <PortalNavigation type="admin" />
    <CjAdminNav current="/admin/cj" />

    <section aria-labelledby="cj-health">
      <h2 id="cj-health">Connection status & health</h2>
      <section className="portal-stat">
        <div className="stat-box"><strong style={{ color: running ? "#067647" : "#b42318" }}>{running ? "Running" : connection?.emergencyStop ? "EMERGENCY STOP" : "Not running"}</strong><span>{overview.status === "CONNECTED" ? "Connected" : overview.status === "ERROR" ? "Connection error" : "Not connected"} · module {overview.enabled && !overview.disabledByEnv ? "on" : "off"}{overview.disabledByEnv ? " (server env)" : ""}</span></div>
        <div className="stat-box"><strong>{tokenLabels[overview.tokenHealth]}</strong><span>Access token · expires {fmtEt(overview.accessTokenExpiresAt)}</span></div>
        <div className="stat-box"><strong>{sandbox ? "Sandbox" : "LIVE"}</strong><span>CJ order mode{sandbox ? " (orders are simulated; set CJ_ORDER_SANDBOX=false on production to go live)" : " — real CJ orders"}</span></div>
        <div className="stat-box"><strong>{fmtEt(connection?.lastCronAt)}</strong><span>Last scheduled sync</span></div>
        <div className="stat-box"><strong>{fmtEt(connection?.lastWebhookAt)}</strong><span>Last CJ webhook</span></div>
        <div className="stat-box"><strong>{jobs(["PENDING", "RUNNING"])} / <span style={{ color: jobs(["DEAD"]) ? "#b42318" : undefined }}>{jobs(["DEAD", "FAILED"])}</span></strong><span>Jobs queued / failed · <Link href="/admin/cj/jobs">Jobs & sync</Link></span></div>
      </section>
      {alerts.length ? <ul className="form-error" role="alert">{alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul> : <p>No alerts.</p>}
      {overview.lastError && <p className="form-error">Last connection error: {overview.lastError}</p>}
    </section>

    <section aria-labelledby="cj-orders">
      <h2 id="cj-orders">Orders</h2>
      <section className="portal-stat">
        <div className="stat-box"><strong>{count(["CREATED"])}</strong><span><Link href="/admin/cj/orders?status=approval">Awaiting approval</Link></span></div>
        <div className="stat-box"><strong>{count(["APPROVED"])}</strong><span><Link href="/admin/cj/orders?status=pay">Ready to pay</Link></span></div>
        <div className="stat-box"><strong style={{ color: count(["NEEDS_ATTENTION", "PAY_UNCONFIRMED", "PAYING"]) ? "#b42318" : undefined }}>{count(["NEEDS_ATTENTION", "PAY_UNCONFIRMED", "PAYING"])}</strong><span><Link href="/admin/cj/orders?status=failed">Failed / needs attention</Link></span></div>
        <div className="stat-box"><strong>{count(["QUEUED", "CREATING"])}</strong><span><Link href="/admin/cj/orders?status=queued">Queued for CJ</Link></span></div>
        <div className="stat-box"><strong>{count(["PAID", "PROCESSING"])} / {count(["SHIPPED"])}</strong><span>Paid / shipped</span></div>
        <div className="stat-box"><strong>{usd(month.profit)}</strong><span><Link href="/admin/cj/reports">Profit, last 30 days</Link> · {month.orders} orders · {usd(month.revenue)} revenue</span></div>
      </section>
    </section>

    <section aria-labelledby="cj-catalog">
      <h2 id="cj-catalog">Catalog</h2>
      <section className="portal-stat">
        <div className="stat-box"><strong>{importedProducts}</strong><span><Link href="/admin/cj/products">Imported products</Link></span></div>
        <div className="stat-box"><strong>{usStock.toLocaleString("en-US")}</strong><span>USA inventory (units)</span></div>
        <div className="stat-box"><strong>{lastSync ? fmtEt(lastSync) : "Never"}</strong><span>Last product sync</span></div>
        <div className="stat-box"><strong>{overview.markupPercent}%</strong><span>Markup · <Link href="/admin/cj/settings">Settings</Link></span></div>
      </section>
    </section>

    <section aria-labelledby="cj-emergency"><h2 id="cj-emergency">Emergency Disable Switch</h2>
      <CjEmergencySwitch active={Boolean(connection?.emergencyStop)} reason={connection?.emergencyStopReason ?? null} since={connection?.emergencyStopAt ? fmtEt(connection.emergencyStopAt) : null} />
    </section>
    <section aria-labelledby="cj-manual"><h2 id="cj-manual">Manual controls</h2>
      <CjManualControls />
      <div style={{ marginTop: 12 }}><CjWebhookRegister registeredAt={overview.webhooksRegisteredAt ? fmtEt(overview.webhooksRegisteredAt) : null} /></div>
    </section>

    <section aria-labelledby="cj-errors"><h2 id="cj-errors">Error logs</h2>{log(errorLogs, "No errors.")}<p><Link href="/admin/cj/logs?level=ERROR">All error logs</Link></p></section>
    <section aria-labelledby="cj-sync-logs"><h2 id="cj-sync-logs">Sync logs</h2>{log(syncLogs, "No activity yet.")}<p><Link href="/admin/cj/logs">All logs</Link></p></section>
    <section aria-labelledby="cj-import-logs"><h2 id="cj-import-logs">Import logs</h2>{log(importLogs, "No imports yet.")}</section>
    <section aria-labelledby="cj-failed-imports"><h2 id="cj-failed-imports">Failed imports</h2>{log(failedImports, "No failed imports.")}</section>
  </main>;
}
