import { AccountEmailAction } from "@/components/AccountEmailAction";
import { getT } from "@/lib/i18n/server";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; welcome?: string }> }) {
  const t = await getT();
  const { token, welcome } = await searchParams;
  if (!token) return <main className="subpage"><div className="empty-state">{t("This reset link is incomplete. Request a new link from the")}{" "}<a href="/forgot-password">{t("password reset page")}</a>.</div></main>;
  return <AccountEmailAction token={token} welcome={welcome === "1"} />;
}
