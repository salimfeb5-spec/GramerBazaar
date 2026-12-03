import { AdminAction } from "@/components/AdminAction";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { isAdminRole, isOwnerRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import Link from "next/link";

export default async function AdminUsersPage() {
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace operations</span>
    <h1>Users</h1>
    <PortalNavigation type="admin" />
    <nav aria-label="Export accounts" style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "0 0 16px" }}>
      <a className="button-outline" href="/api/admin/database/customers/export?scope=all&format=xlsx">Download customers (Excel)</a>
      <a className="button-outline" href="/api/admin/database/customers/export?scope=all&format=csv">Download customers (CSV)</a>
    </nav>
    <div style={{ display: "grid", gap: 12 }}>{users.map((user) => <article className="portal-card" key={user.id}>
      <h2>{user.name ?? "No name"}</h2>
      <p>{user.email} · {user.role} · {user.isActive ? "Active" : "Disabled"} · Joined {user.createdAt.toLocaleDateString()}</p>
      <details>
        <summary>Profile contact details</summary>
        <p>{[user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || "Name not provided"} · Mobile: {user.phone || "Not provided"}</p>
        {user.about && <p>About: {user.about}</p>}
        {user.addresses.length ? user.addresses.map((address, index) => <p key={`${user.id}-address-${index}`}>
          {address.label}{address.isDefault ? " · Default" : ""}: {address.recipientName} · {address.phone} · {address.addressLine}{address.addressLine2 ? `, ${address.addressLine2}` : ""} · {[address.city, address.state, address.postalCode, address.country].filter(Boolean).join(", ")}
        </p>) : <p>No saved customer addresses.</p>}
      </details>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <Link className="button-outline" href={`/admin/database/${user.id}`}>View profile</Link>
        {(user.role === "CUSTOMER" || user.role === "VENDOR") && <AdminAction endpoint={`/api/admin/users/${user.id}`} label={`Make ${user.role === "CUSTOMER" ? "vendor" : "customer"}`} update={{ role: user.role === "CUSTOMER" ? "VENDOR" : "CUSTOMER" }} />}
        {user.id !== session.user.id && (!isAdminRole(user.role) || isOwnerRole(session.user.role)) && <AdminAction endpoint={`/api/admin/users/${user.id}`} label={user.isActive ? "Disable account" : "Enable account"} update={{ isActive: !user.isActive }} />}
      </div>
    </article>)}</div>
  </main>;
}
