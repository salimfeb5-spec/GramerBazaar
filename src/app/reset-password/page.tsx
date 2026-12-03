import { AccountEmailAction } from "@/components/AccountEmailAction";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; welcome?: string }> }) {
  const { token, welcome } = await searchParams;
  if (!token) return <main className="subpage"><div className="empty-state">This reset link is incomplete. Request a new link from the <a href="/forgot-password">password reset page</a>.</div></main>;
  return <AccountEmailAction token={token} welcome={welcome === "1"} />;
}
