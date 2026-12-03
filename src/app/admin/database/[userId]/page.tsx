import Link from "next/link";
import { notFound } from "next/navigation";
import { AccountActions } from "@/components/AccountActions";
import { AccountEditForm } from "@/components/AccountEditForm";
import { PortalNavigation } from "@/components/PortalNavigation";
import { accountProfile } from "@/lib/admin-accounts";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getT } from "@/lib/i18n/server";
import type { Translate } from "@/lib/i18n/translate";

const when = (t: Translate, date: Date | null) => date ? t.date(date, { dateStyle: "medium", timeStyle: "short" }) : t("Never");

export default async function AccountProfilePage({ params }: { params: Promise<{ userId: string }> }) {
  const t = await getT();
  const session = await requireAdmin();
  const { userId } = await params;
  const profile = await accountProfile(prisma, userId);
  if (!profile) notFound();
  const { user, status, deletion, history } = profile;
  const isVendor = Boolean(user.vendor);
  const place = isVendor ? user.vendor : user.addresses[0];
  const backHref = isVendor ? "/admin/vendors" : "/admin/users";

  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Database Management")}</span>
    <h1>{[user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || user.email}</h1>
    <PortalNavigation type="admin" />
    <p><Link href={backHref}>{t("← Back to")}{" "}{isVendor ? t("Vendors") : t("Customers")}{" "}{t("Database")}</Link></p>
    <article className="portal-card">
      <p>{isVendor ? `Vendor: ${user.vendor?.name} · ${user.vendor?.isApproved ? "Approved" : "Not approved"}` : t("Customer")}{" "}{t("· Status:")}{" "}<strong>{status}</strong></p>
      <p>{t("Email:")}{" "}{user.email}{" "}{t("· Phone:")}{" "}{user.phone || "—"}</p>
      <p>{t("Address:")}{" "}{[place?.addressLine, place?.addressLine2, place?.city, place?.state, place?.postalCode].filter(Boolean).join(", ") || "—"}</p>
      <p>{t("Registered:")}{" "}{when(t, user.createdAt)}{" "}{t("· Last login:")}{" "}{when(t, user.lastLoginAt)}{user.deletedAt ? ` · Deleted: ${when(t, user.deletedAt)}` : ""}</p>
      {user.about && <p>{t("About:")}{" "}{user.about}</p>}
      {user.id !== session.user.id && <AccountActions id={user.id} label={`${user.name ?? user.email} (${user.email})`} status={status} approvedVendor={user.vendor?.isApproved ?? null} showProfileLinks={false} returnHref={backHref} />}
    </article>
    <article className="portal-card">
      <h2>{t("Linked records")}</h2>
      {deletion?.dependencies.length ? <ul>{deletion.dependencies.map((item) => <li key={item.code}>{item.label}: {t.num(item.count)}{item.kind === "active" ? t(" (active)") : ""}</li>)}</ul> : <p>{t("No linked records. Permanent delete is possible.")}</p>}
    </article>
    {status !== "DELETED" && <AccountEditForm id={user.id} initial={{
      firstName: user.firstName ?? "", lastName: user.lastName ?? "", phone: user.phone ?? "",
      addressLine: place?.addressLine ?? "", addressLine2: place?.addressLine2 ?? "", city: place?.city ?? "", state: place?.state ?? "", postalCode: place?.postalCode ?? ""
    }} />}
    <article className="portal-card">
      <h2>{t("Admin audit trail")}</h2>
      {history.length ? <ul>{history.map((entry) => <li key={entry.id}>{when(t, entry.createdAt)} · {entry.action}</li>)}</ul> : <p>{t("No admin actions recorded.")}</p>}
    </article>
  </main>;
}
