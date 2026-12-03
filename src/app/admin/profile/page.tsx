import Image from "next/image";
import Link from "next/link";
import { requireAdmin } from "@/lib/portal-access";
import { isOwnerRole } from "@/lib/admin-roles";
import { FacebookAccountSettings } from "@/components/FacebookAccountSettings";

export default async function AdminProfilePage() {
  const session = await requireAdmin();
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace administration</span>
    <h1>Administrator profile</h1>
    <section className="portal-card admin-profile-card">
      {session.user.image
        ? <Image className="admin-profile-picture" src={session.user.image} alt="" width={72} height={72} unoptimized />
        : <span className="admin-profile-avatar" aria-hidden="true">{(session.user.name ?? "A").slice(0, 1).toUpperCase()}</span>}
      <div><h2>{session.user.displayName}</h2><p>{session.user.email}</p><p>Administrator</p></div>
    </section>
    {/* Master Admin only (the page itself is also Master Admin only). */}
    {isOwnerRole(session.user.role) && <Link href="/admin/settings/sub-admins" className="portal-card subadmin-settings-link">
      <div><strong>Sub-Admin Management</strong><p>Create and manage up to 15 Sub-Admin accounts.</p></div>
      <span className="button-primary" aria-hidden="true">Open</span>
    </Link>}
    <p className="notice">Account security and access are managed through the administrator account.</p>
    <FacebookAccountSettings userId={session.user.id} returnTo="/admin/profile" />
    <Link className="button-outline" href="/admin">Back to dashboard</Link>
  </main>;
}
