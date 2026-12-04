import Link from "next/link";
import { AuthForm } from "@/components/AuthForm";
import { getT } from "@/lib/i18n/server";
import { socialProviders } from "@/lib/social-auth";

export default async function VendorRegistrationPage() {
  const t = await getT();
  return <section className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("For independent shops")}</span>
    <h1>{t("Register as a vendor")}</h1>
    <p className="subpage-lead">{t("Create and verify your account first. Once signed in, complete the shop application and our team will review it before products can be published.")}</p>
    <div style={{ maxWidth: 500, margin: "20px auto" }}><AuthForm mode="register" redirectTo="/vendor" social={socialProviders()} /></div>
    <p className="subpage-lead" style={{ textAlign: "center" }}>{t("Already have an account?")}{" "}<Link href="/vendor">{t("Continue to your seller studio")}</Link>.</p>
  </section>;
}
