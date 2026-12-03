import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { categoryLabel, statusLabel } from "@/lib/support-categories";
import { noIndexMetadata } from "@/lib/seo";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";
import type { Metadata } from "next";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata({ ...noIndexMetadata, title: "My support tickets", description: "View your support requests and their status." }, createTranslator(locale), locale);
}

export default async function MySupportTicketsPage() {
  const t = await getT();
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=/support");
  const tickets = await prisma.supportTicket.findMany({
    where: { userId: session.user.id },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    select: { id: true, ticketNumber: true, subject: true, category: true, status: true, lastMessageAt: true }
  });
  return <main className="subpage">
    <nav className="information-breadcrumb" aria-label={t("Breadcrumb")}><Link href="/">{t("Home")}</Link><span aria-hidden="true">/</span><span aria-current="page">{t("Support")}</span></nav>
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Support")}</span>
    <h1>{t("My support tickets")}</h1>
    <p>{t("Find answers in the")}{" "}<Link href="/info/help">{t("Help Center")}</Link>{t(", or contact")}{" "}<a href="mailto:support@gramerbazaar.com">{t("support@gramerbazaar.com")}</a>{t(". Live chat is not currently available.")}</p>
    <p><Link className="button-primary" href="/help">{t("New request")}</Link></p>
    {!tickets.length ? <div className="empty-state">{t("You haven't contacted support yet.")}</div> : <div style={{ display: "grid", gap: 12, marginTop: 15 }}>{tickets.map((ticket) => <Link className="portal-card support-row" href={`/support/${ticket.id}`} key={ticket.id}>
      <div><strong>{ticket.subject}</strong><p>{ticket.ticketNumber} · {categoryLabel(ticket.category)} · {t.date(ticket.lastMessageAt, { dateStyle: "short", timeStyle: "medium" })}</p></div>
      <span className="support-status">{statusLabel(ticket.status)}</span>
    </Link>)}</div>}
  </main>;
}
