import type { Metadata } from "next";
import { readEmailOptOutToken } from "@/lib/email-layout";
import { prisma } from "@/lib/prisma";
import { noIndexMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";
export const metadata: Metadata = noIndexMetadata;

/** Review request email opt-out, opened from the email footer (no sign-in needed). */
export default async function ReviewEmailPreferencesPage({ searchParams }: { searchParams: Promise<{ token?: string; saved?: string }> }) {
  const { token = "", saved } = await searchParams;
  const userId = readEmailOptOutToken("review-requests", token);
  const user = userId ? await prisma.user.findUnique({ where: { id: userId }, select: { reviewRequestEmailsEnabled: true } }) : null;
  if (!user) return <main className="subpage"><h1>Email preferences</h1><p className="notice" role="alert">This link is invalid.</p></main>;
  return <main className="subpage mk-page">
    <h1>Review request emails</h1>
    {saved && <p role="status" className="mk-feedback">{saved === "off" ? "Done — we will not ask you for reviews by email anymore." : "Review request emails are on again."}</p>}
    <section className="form-card">
      <p>“How was your purchase?” emails after delivery are <strong>{user.reviewRequestEmailsEnabled ? "on" : "off"}</strong>. Order and shipping emails are not affected.</p>
      <form method="post" action="/api/review-requests/email-preferences">
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="action" value={user.reviewRequestEmailsEnabled ? "off" : "on"} />
        <button type="submit" className={user.reviewRequestEmailsEnabled ? "button-outline" : "button-primary"}>{user.reviewRequestEmailsEnabled ? "Don't ask me for reviews" : "Turn review emails back on"}</button>
      </form>
    </section>
  </main>;
}
