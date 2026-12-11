import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { getT } from "@/lib/i18n/server";
import { AdminChangePasswordForm } from "./AdminChangePasswordForm";

export const dynamic = "force-dynamic";

/** Security → Change Password (Admin and Sub-Admin). */
export default async function AdminChangePasswordPage() {
  const t = await getT();
  await requireAdmin();
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Security")}</span>
    <h1>{t("Change Password")}</h1>
    <PortalNavigation type="admin" />
    <p className="subpage-lead">{t("After the change you are signed out on every device and sign in again with the new password.")}</p>
    <AdminChangePasswordForm />
  </main>;
}
