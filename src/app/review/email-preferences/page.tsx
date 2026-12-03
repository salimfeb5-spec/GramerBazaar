import type { Metadata } from "next";
import { readEmailOptOutToken } from "@/lib/email-layout";
import { prisma } from "@/lib/prisma";
import { noIndexMetadata } from "@/lib/seo";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = noIndexMetadata;

/** Review request email opt-out, opened from the email footer (no sign-in needed). */
export default async function ReviewEmailPreferencesPage({ searchParams }: { searchParams: Promise<{ token?: string; saved?: string }> }) {
  const t = await getT();
  const { token = "", saved } = await searchParams;
  const userId = readEmailOptOutToken("review-requests", token);
  const user = userId ? await prisma.user.findUnique({ where: { id: userId }, select: { reviewRequestEmailsEnabled: true } }) : null;
  if (!user) return <main className="subpage"><h1>{t("Email preferences")}</h1><p className="notice" role="alert">{t("This link is invalid.")}</p></main>;
  return <main className="subpage mk-page">
    <h1>{t("Review request emails")}</h1>
    {saved && <p role="status" className="mk-feedback">{saved === "off" ? t("Done — we will not ask you for reviews by email anymore.") : t("Review request emails are on again.")}</p>}
    <section className="form-card">
      <p>{t("“How was your purchase?” emails after delivery are")}{" "}<strong>{user.reviewRequestEmailsEnabled ? t("on") : t("off")}</strong>{t(". Order and shipping emails are not affected.")}</p>
      <form method="post" action="/api/review-requests/email-preferences">
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="action" value={user.reviewRequestEmailsEnabled ? "off" : "on"} />
        <button type="submit" className={user.reviewRequestEmailsEnabled ? "button-outline" : "button-primary"}>{user.reviewRequestEmailsEnabled ? t("Don't ask me for reviews") : t("Turn review emails back on")}</button>
      </form>
    </section>
  </main>;
}
