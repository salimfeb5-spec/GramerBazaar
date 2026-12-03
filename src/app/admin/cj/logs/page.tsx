import Link from "next/link";
import { requireAdmin } from "@/lib/portal-access";
import { PortalNavigation } from "@/components/PortalNavigation";
import { CjAdminNav } from "@/components/CjAdminNav";
import { prisma } from "@/lib/prisma";
import { fmtEt } from "@/lib/cj/labels";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const KINDS = ["AUDIT", "ORDER", "PAYMENT", "TRACKING", "WEBHOOK", "JOB", "CRON", "INVENTORY_SYNC", "PRODUCT_SYNC", "IMPORT", "AUTH", "SETTINGS", "API_ERROR"] as const;
const LEVELS = ["ERROR", "WARN", "INFO"] as const;

export default async function CjLogsPage({ searchParams }: { searchParams: Promise<{ kind?: string; level?: string; page?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const params = await searchParams;
  const kind = KINDS.find((value) => value === params.kind);
  const level = LEVELS.find((value) => value === params.level);
  const page = Math.max(1, Math.min(100, Number(params.page) || 1));
  const where = { ...(kind ? { kind } : {}), ...(level ? { level } : {}) };
  const [logs, total] = await Promise.all([
    prisma.cjLog.findMany({ where, orderBy: { createdAt: "desc" }, take: 100, skip: (page - 1) * 100 }),
    prisma.cjLog.count({ where })
  ]);
  const actorIds = [...new Set(logs.map((log) => log.actorId).filter((value): value is string => Boolean(value)))];
  const actors = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true } }) : [];
  const actorEmail = new Map(actors.map((actor) => [actor.id, actor.email]));
  const link = (next: Record<string, string | undefined>) => {
    const query = new URLSearchParams(Object.entries({ kind, level, ...next }).filter(([, value]) => value) as Array<[string, string]>).toString();
    return `/admin/cj/logs${query ? `?${query}` : ""}`;
  };
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · CJ Integration")}</span>
    <h1>{t("Logs")}</h1>
    <p className="subpage-lead">{t("Sync logs, error logs and the audit trail of admin actions (approve, pay, cancel, settings, emergency stop). Secrets are never logged.")}</p>
    <PortalNavigation type="admin" />
    <CjAdminNav current="/admin/cj/logs" />
    <nav aria-label={t("Log level")} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
      <Link href={link({ level: undefined, page: undefined })} className={!level ? "button-primary" : "button-outline"}>{t("All levels")}</Link>
      {LEVELS.map((value) => <Link key={value} href={link({ level: value, page: undefined })} className={level === value ? "button-primary" : "button-outline"}>{value === "ERROR" ? t("Error logs") : value}</Link>)}
    </nav>
    <nav aria-label={t("Log type")} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
      <Link href={link({ kind: undefined, page: undefined })} className={!kind ? "button-primary" : "button-outline"}>{t("All types")}</Link>
      {KINDS.map((value) => <Link key={value} href={link({ kind: value, page: undefined })} className={kind === value ? "button-primary" : "button-outline"}>{value === "AUDIT" ? t("Audit") : value}</Link>)}
    </nav>
    <p>{t.num(total)}{" "}{t("entries · page")}{" "}{t.num(page)}</p>
    {logs.length ? <table className="admin-payments-table"><thead><tr><th>{t("When")}</th><th>{t("Type")}</th><th>{t("Level")}</th><th>{t("Message")}</th><th>{t("Reference")}</th><th>{t("By")}</th></tr></thead><tbody>
      {logs.map((log) => <tr key={log.id}><td>{fmtEt(log.createdAt)}</td><td>{t.status(log.kind)}</td><td style={{ color: log.level === "ERROR" ? "#b42318" : undefined }}>{log.level}</td><td>{log.message}</td><td><small>{log.ref ?? "—"}</small></td><td><small>{log.actorId ? actorEmail.get(log.actorId) ?? t("admin") : t("system")}</small></td></tr>)}
    </tbody></table> : <p>{t("No log entries.")}</p>}
    <p style={{ display: "flex", gap: 8 }}>
      {page > 1 && <Link className="button-outline" href={link({ page: String(page - 1) })}>{t("Newer")}</Link>}
      {page * 100 < total && <Link className="button-outline" href={link({ page: String(page + 1) })}>{t("Older")}</Link>}
    </p>
  </main>;
}
