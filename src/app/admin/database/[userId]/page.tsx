import Link from "next/link";
import { notFound } from "next/navigation";
import { AccountActions } from "@/components/AccountActions";
import { AccountEditForm } from "@/components/AccountEditForm";
import { PortalNavigation } from "@/components/PortalNavigation";
import { accountProfile } from "@/lib/admin-accounts";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";

const when = (date: Date | null) => date ? date.toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }) + " UTC" : "Never";

export default async function AccountProfilePage({ params }: { params: Promise<{ userId: string }> }) {
  const session = await requireAdmin();
  const { userId } = await params;
  const profile = await accountProfile(prisma, userId);
  if (!profile) notFound();
  const { user, status, deletion, history } = profile;
  const isVendor = Boolean(user.vendor);
  const place = isVendor ? user.vendor : user.addresses[0];
  const backHref = isVendor ? "/admin/vendors" : "/admin/users";

  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Database Management</span>
    <h1>{[user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || user.email}</h1>
    <PortalNavigation type="admin" />
    <p><Link href={backHref}>← Back to {isVendor ? "Vendors" : "Customers"} Database</Link></p>
    <article className="portal-card">
      <p>{isVendor ? `Vendor: ${user.vendor?.name} · ${user.vendor?.isApproved ? "Approved" : "Not approved"}` : "Customer"} · Status: <strong>{status}</strong></p>
      <p>Email: {user.email} · Phone: {user.phone || "—"}</p>
      <p>Address: {[place?.addressLine, place?.addressLine2, place?.city, place?.state, place?.postalCode].filter(Boolean).join(", ") || "—"}</p>
      <p>Registered: {when(user.createdAt)} · Last login: {when(user.lastLoginAt)}{user.deletedAt ? ` · Deleted: ${when(user.deletedAt)}` : ""}</p>
      {user.about && <p>About: {user.about}</p>}
      {user.id !== session.user.id && <AccountActions id={user.id} label={`${user.name ?? user.email} (${user.email})`} status={status} approvedVendor={user.vendor?.isApproved ?? null} showProfileLinks={false} returnHref={backHref} />}
    </article>
    <article className="portal-card">
      <h2>Linked records</h2>
      {deletion?.dependencies.length ? <ul>{deletion.dependencies.map((item) => <li key={item.code}>{item.label}: {item.count}{item.kind === "active" ? " (active)" : ""}</li>)}</ul> : <p>No linked records. Permanent delete is possible.</p>}
    </article>
    {status !== "DELETED" && <AccountEditForm id={user.id} initial={{
      firstName: user.firstName ?? "", lastName: user.lastName ?? "", phone: user.phone ?? "",
      addressLine: place?.addressLine ?? "", addressLine2: place?.addressLine2 ?? "", city: place?.city ?? "", state: place?.state ?? "", postalCode: place?.postalCode ?? ""
    }} />}
    <article className="portal-card">
      <h2>Admin audit trail</h2>
      {history.length ? <ul>{history.map((entry) => <li key={entry.id}>{when(entry.createdAt)} · {entry.action}</li>)}</ul> : <p>No admin actions recorded.</p>}
    </article>
  </main>;
}
