import { AdminAction } from "@/components/AdminAction";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { isAdminRole, isOwnerRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import Link from "next/link";
import { getT } from "@/lib/i18n/server";

export default async function AdminUsersPage() {
  const t = await getT();
  const session = await requireAdmin();
  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      about: true,
      role: true,
      isActive: true,
      emailVerified: true,
      passwordHash: true,
      createdAt: true,
      addresses: {
        select: { label: true, recipientName: true, phone: true, addressLine: true, addressLine2: true, city: true, state: true, postalCode: true, country: true, isDefault: true },
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }]
      }
    },
    orderBy: { createdAt: "desc" },
    take: 100
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Users")}</h1>
    <PortalNavigation type="admin" />
    <nav aria-label={t("Export accounts")} style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "0 0 16px" }}>
      <a className="button-outline" href="/api/admin/database/customers/export?scope=all&format=xlsx">{t("Download customers (Excel)")}</a>
      <a className="button-outline" href="/api/admin/database/customers/export?scope=all&format=csv">{t("Download customers (CSV)")}</a>
    </nav>
    <div style={{ display: "grid", gap: 12 }}>{users.map((user) => <article className="portal-card" key={user.id}>
      <h2>{user.name ?? t("No name")}</h2>
      <p>{user.email} · {t.status(user.role)} · {user.isActive ? t("Active") : t("Disabled")}{user.passwordHash && !user.emailVerified ? ` · ${t("Awaiting approval")}` : ""}{" "}{t("· Joined")}{" "}{t.date(user.createdAt, { year: "numeric", month: "numeric", day: "numeric" })}</p>
      <details>
        <summary>{t("Profile contact details")}</summary>
        <p>{[user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || t("Name not provided")}{" "}{t("· Mobile:")}{" "}{user.phone || t("Not provided")}</p>
        {user.about && <p>{t("About:")}{" "}{user.about}</p>}
        {user.addresses.length ? user.addresses.map((address, index) => <p key={`${user.id}-address-${index}`}>
          {address.label}{address.isDefault ? t(" · Default") : ""}: {address.recipientName} · {address.phone} · {address.addressLine}{address.addressLine2 ? `, ${address.addressLine2}` : ""} · {[address.city, address.state, address.postalCode, address.country].filter(Boolean).join(", ")}
        </p>) : <p>{t("No saved customer addresses.")}</p>}
      </details>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <Link className="button-outline" href={`/admin/database/${user.id}`}>{t("View profile")}</Link>
        {/* Email/password accounts that could not verify by email (no email delivery) are approved here. */}
        {user.passwordHash && !user.emailVerified && !isAdminRole(user.role) && <AdminAction endpoint={`/api/admin/users/${user.id}`} label={t("Approve account")} update={{ approve: true }} />}
        {(user.role === "CUSTOMER" || user.role === "VENDOR") && <AdminAction endpoint={`/api/admin/users/${user.id}`} label={`Make ${user.role === "CUSTOMER" ? "vendor" : "customer"}`} update={{ role: user.role === "CUSTOMER" ? "VENDOR" : "CUSTOMER" }} />}
        {user.id !== session.user.id && (!isAdminRole(user.role) || isOwnerRole(session.user.role)) && <AdminAction endpoint={`/api/admin/users/${user.id}`} label={user.isActive ? t("Disable account") : t("Enable account")} update={{ isActive: !user.isActive }} />}
      </div>
    </article>)}</div>
  </main>;
}
