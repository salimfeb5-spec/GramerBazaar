import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { CreateSubAdminForm, SubAdminActions } from "@/components/SubAdminControls";
import { MAX_SUB_ADMINS } from "@/lib/admin-roles";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { getT } from "@/lib/i18n/server";
import type { Translate } from "@/lib/i18n/translate";

export const dynamic = "force-dynamic";

const actionLabels: Record<string, string> = {
  sub_admin_created: "Created", sub_admin_suspended: "Suspended", sub_admin_reactivated: "Reactivated",
  sub_admin_password_reset: "Password reset", sub_admin_deleted: "Deleted", sub_admin_updated: "Edited"
};
const when = (t: Translate, date: Date | null) => date ? t.date(date, { dateStyle: "medium", timeStyle: "short" }) : t("Never");

// Settings → Sub-Admin Management. Master Admin only.
export default async function SubAdminManagementPage() {
  const t = await getT();
  await requireAdmin({ owner: true });
  const [subAdmins, auditRows] = await Promise.all([
    prisma.user.findMany({
      where: { role: "SUB_ADMIN", deletedAt: null },
      select: { id: true, name: true, email: true, isActive: true, lastLoginAt: true, createdAt: true, vendor: { select: { name: true, slug: true } } },
      orderBy: { createdAt: "desc" }
    }),
    prisma.adminAccountAudit.findMany({ where: { targetRole: "SUB_ADMIN" }, orderBy: { createdAt: "desc" }, take: 30 })
  ]);
  const actorIds = [...new Set(auditRows.map((row) => row.actorId))];
  const actors = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true } }) : [];
  const actorEmail = new Map(actors.map((actor) => [actor.id, actor.email ?? actor.id]));
  const used = subAdmins.length;

  return <main className="subpage subadmin-page">
    <nav className="subadmin-breadcrumb" aria-label={t("Breadcrumb")}><Link href="/admin/profile">{t("Settings")}</Link><span aria-hidden="true">/</span><span>{t("Sub-Admin Management")}</span></nav>
    <h1>{t("Sub-Admin Management")}</h1>
    <p className="subpage-lead">{t("Sub-Admins have the same admin access as you, except Payout Management, Payment Settings and admin account management.")}</p>
    <PortalNavigation type="admin" />

    <section className="subadmin-usage portal-card" aria-label={t("Sub-Admin limit")}>
      <div><strong>{t.num(used)}{" "}{t("of")}{" "}{t.num(MAX_SUB_ADMINS)}</strong><span>{t("Sub-Admin accounts used")}</span></div>
      <div className="subadmin-meter" role="meter" aria-valuemin={0} aria-valuemax={MAX_SUB_ADMINS} aria-valuenow={used}><span style={{ width: `${Math.min(100, (used / MAX_SUB_ADMINS) * 100)}%` }} /></div>
    </section>

    <div className="subadmin-layout">
      <CreateSubAdminForm remaining={MAX_SUB_ADMINS - used} />
      <aside className="portal-card subadmin-info">
        <h2>{t("How Sub-Admins work")}</h2>
        <ul>
          <li>{t("Sign in at")}{" "}<code>/admin/login</code>{" "}{t("and land on the admin dashboard.")}</li>
          <li>{t("Same pages, menus and actions as the Master Admin.")}</li>
          <li>{t("No access to Payout Management, Payment Settings, Sub-Admin Management or other admin accounts.")}</li>
          <li>{t("The Store Name is listed publicly. Customers see only the store name, never “Sub-Admin”, “Admin” or “Staff”.")}</li>
          <li>{t("Sub-Admins never use Seller Studio.")}</li>
          <li>{t("Up to")}{" "}{t.num(MAX_SUB_ADMINS)}{" "}{t("Sub-Admins. Deleting one frees a slot.")}</li>
        </ul>
      </aside>
    </div>

    <h2 className="subadmin-section-title">{t("Sub-Admins")}</h2>
    {subAdmins.length === 0 ? <div className="empty-state">{t("No Sub-Admins yet. Create the first one above.")}</div> :
      <div className="subadmin-list">{subAdmins.map((user) => <article className="portal-card subadmin-card" key={user.id}>
        <div className="subadmin-card-main">
          <div className="subadmin-avatar" aria-hidden="true">{(user.name ?? user.email ?? "?").slice(0, 1).toUpperCase()}</div>
          <div className="subadmin-identity">
            <h3>{user.name ?? t("No name")} <span className={user.isActive ? "subadmin-pill subadmin-pill-ok" : "subadmin-pill subadmin-pill-off"}>{user.isActive ? t("Active") : t("Suspended")}</span></h3>
            <p>{user.email}</p>
          </div>
        </div>
        <dl className="subadmin-meta">
          <div><dt>{t("Store name")}</dt><dd>{user.vendor ? <Link href={`/vendors/${user.vendor.slug}`}>{user.vendor.name}</Link> : "—"}</dd></div>
          <div><dt>{t("Last login")}</dt><dd>{when(t, user.lastLoginAt)}</dd></div>
          <div><dt>{t("Created")}</dt><dd>{when(t, user.createdAt)}</dd></div>
        </dl>
        <SubAdminActions userId={user.id} isActive={user.isActive} name={user.name ?? user.email ?? "this Sub-Admin"} email={user.email ?? ""} storeName={user.vendor?.name ?? ""} />
      </article>)}</div>}

    <h2 className="subadmin-section-title">{t("Activity log")}</h2>
    {auditRows.length === 0 ? <div className="empty-state">{t("No activity yet.")}</div> : <div className="portal-card subadmin-audit"><table>
      <thead><tr><th>{t("When")}</th><th>{t("Action")}</th><th>{t("Sub-Admin")}</th><th>{t("By")}</th></tr></thead>
      <tbody>{auditRows.map((row) => <tr key={row.id}>
        <td>{when(t, row.createdAt)}</td>
        <td>{actionLabels[row.action] ?? row.action}</td>
        <td>{row.targetEmail ?? row.targetId}</td>
        <td>{actorEmail.get(row.actorId) ?? row.actorId}</td>
      </tr>)}</tbody>
    </table></div>}
  </main>;
}
