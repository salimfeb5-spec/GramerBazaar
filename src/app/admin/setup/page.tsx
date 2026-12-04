import Link from "next/link";
import { FirstAdminSetupForm } from "@/components/FirstAdminSetupForm";
import { hasMasterAdmin, setupTokenConfigured } from "@/lib/admin-bootstrap";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

// First Master Admin setup. Only usable while no active Master Admin exists and ADMIN_SETUP_TOKEN is set.
export default async function AdminSetupPage() {
  const t = await getT();
  const [adminExists, tokenReady] = [await hasMasterAdmin().catch(() => true), setupTokenConfigured()];
  return <main className="subpage" style={{ paddingTop: 32 }}>
    <div className="form-card">
      <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("GramerBazaar admin")}</span>
      <h1>{t("First admin setup")}</h1>
      {adminExists
        ? <p className="notice">{t("Setup is already complete.")}{" "}<Link href="/admin/login">{t("Sign in to the admin panel")}</Link></p>
        : !tokenReady
          ? <p className="notice">{t("Setup is locked. Add an ADMIN_SETUP_TOKEN environment variable (at least 24 random characters) in Vercel, redeploy, then open this page again. Or run npm run admin:create on your computer.")}</p>
          : <FirstAdminSetupForm />}
    </div>
  </main>;
}
