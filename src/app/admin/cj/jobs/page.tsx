import { requireAdmin } from "@/lib/portal-access";
import { PortalNavigation } from "@/components/PortalNavigation";
import { CjAdminNav } from "@/components/CjAdminNav";
import { CjJobActions, CjManualControls } from "@/components/CjOperations";
import { prisma } from "@/lib/prisma";
import { fmtEt } from "@/lib/cj/labels";

export const dynamic = "force-dynamic";

export default async function CjJobsPage() {
  await requireAdmin();
  const [byStatus, failed, pending, recent, connection] = await Promise.all([
    prisma.cjJob.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.cjJob.findMany({ where: { status: { in: ["DEAD", "FAILED"] } }, orderBy: { updatedAt: "desc" }, take: 50 }),
    prisma.cjJob.findMany({ where: { status: { in: ["PENDING", "RUNNING"] } }, orderBy: { runAt: "asc" }, take: 50 }),
    prisma.cjJob.findMany({ where: { status: { in: ["DONE", "CANCELLED"] } }, orderBy: { finishedAt: "desc" }, take: 30 }),
    prisma.cjConnection.findUnique({ where: { id: "default" }, select: { lastWorkerRunAt: true, lastCronAt: true, lastWebhookAt: true, workerLeaseUntil: true, emergencyStop: true } })
  ]);
  const count = (status: string) => byStatus.find((row) => row.status === status)?._count._all ?? 0;
  const table = (rows: typeof failed, showActions: boolean) => <table className="admin-payments-table"><thead><tr><th>Job</th><th>Status</th><th>Attempts</th><th>Run at</th><th>Last error</th><th>Payload</th>{showActions && <th>Actions</th>}</tr></thead><tbody>
    {rows.map((job) => <tr key={job.id}><td>{job.type}</td><td>{job.status}</td><td>{job.attempts}/{job.maxAttempts}</td><td>{fmtEt(job.runAt)}</td><td>{job.lastError ?? "—"}</td><td><code style={{ fontSize: 12 }}>{job.payload ? JSON.stringify(job.payload).slice(0, 120) : "—"}</code></td>{showActions && <td><CjJobActions id={job.id} status={job.status} /></td>}</tr>)}
  </tbody></table>;
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Admin · CJ Integration</span>
    <h1>Jobs & sync</h1>
    <p className="subpage-lead">Background queue: CJ order creation, order status & tracking sync, inventory, price and product sync. One worker at a time, 1 CJ request per second. Jobs never pay CJ.</p>
    <PortalNavigation type="admin" />
    <CjAdminNav current="/admin/cj/jobs" />
    <section className="portal-stat">
      <div className="stat-box"><strong>{count("PENDING") + count("RUNNING")}</strong><span>Queued / running</span></div>
      <div className="stat-box"><strong style={{ color: count("DEAD") ? "#b42318" : undefined }}>{count("DEAD") + count("FAILED")}</strong><span>Failed jobs</span></div>
      <div className="stat-box"><strong>{fmtEt(connection?.lastWorkerRunAt)}</strong><span>Last worker run{connection?.workerLeaseUntil && connection.workerLeaseUntil > new Date() ? " · running now" : ""}</span></div>
      <div className="stat-box"><strong>{fmtEt(connection?.lastCronAt)}</strong><span>Last scheduled sync</span></div>
      <div className="stat-box"><strong>{fmtEt(connection?.lastWebhookAt)}</strong><span>Last CJ webhook</span></div>
    </section>
    {connection?.emergencyStop && <p className="form-error" role="alert">Emergency stop is ON: the queue is paused.</p>}
    <h2>Manual controls</h2>
    <CjManualControls />
    <h2>Failed jobs</h2>
    {failed.length ? table(failed, true) : <p>No failed jobs.</p>}
    <h2>Queued</h2>
    {pending.length ? table(pending, true) : <p>Nothing queued.</p>}
    <h2>Recently finished</h2>
    {recent.length ? table(recent, false) : <p>No finished jobs yet.</p>}
  </main>;
}
