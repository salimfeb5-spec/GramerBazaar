import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { categoryLabel, statusLabel, supportCategories, supportStatuses } from "@/lib/support-categories";
import { getT } from "@/lib/i18n/server";

export default async function AdminSupportPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; category?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const query = await searchParams;
  const q = query.q?.trim().slice(0, 100);
  const status = supportStatuses.find((value) => value === query.status);
  const category = supportCategories.find(([value]) => value === query.category)?.[0];
  const where: Prisma.SupportTicketWhereInput = {
    ...(status ? { status } : {}),
    ...(category ? { category } : {}),
    ...(q ? { OR: [
      { ticketNumber: { contains: q, mode: "insensitive" } },
      { subject: { contains: q, mode: "insensitive" } },
      { name: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } }
    ] } : {})
  };
  const [tickets, grouped] = await Promise.all([
    prisma.supportTicket.findMany({ where, orderBy: { lastMessageAt: "desc" }, take: 200, select: { id: true, ticketNumber: true, name: true, email: true, subject: true, category: true, status: true, lastMessageAt: true } }),
    prisma.supportTicket.groupBy({ by: ["status"], _count: { _all: true } })
  ]);
  const counts = new Map(grouped.map((row) => [row.status, row._count._all]));
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Support Center")}</h1>
    <PortalNavigation type="admin" />
    <div className="portal-grid">{supportStatuses.map((value) => <div className="portal-card" key={value}><p>{statusLabel(value)}</p><strong style={{ fontSize: 24 }}>{t.num(counts.get(value) ?? 0)}</strong></div>)}</div>
    <form className="support-filters" method="get">
      <label>{t("Search")}<input name="q" defaultValue={q ?? ""} placeholder={t("Ticket, subject, name or email")} /></label>
      <label>{t("Status")}<select name="status" defaultValue={status ?? ""}><option value="">{t("All")}</option>{supportStatuses.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select></label>
      <label>{t("Category")}<select name="category" defaultValue={category ?? ""}><option value="">{t("All")}</option>{supportCategories.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
      <button className="button-primary" type="submit">{t("Filter")}</button>
      <Link className="button-outline" href="/admin/support">{t("Reset")}</Link>
    </form>
    {!tickets.length ? <div className="empty-state">{t("No support tickets match.")}</div> : <div style={{ display: "grid", gap: 12 }}>{tickets.map((ticket) => <Link className={`portal-card support-row ${ticket.status === "NEW" ? "is-unread" : ""}`} href={`/admin/support/${ticket.id}`} key={ticket.id}>
      <div><strong>{ticket.status === "NEW" && <span aria-label={t("Unread")}>● </span>}{ticket.subject}</strong><p>{ticket.ticketNumber} · {ticket.name} ({ticket.email}) · {categoryLabel(ticket.category)} · {t.date(ticket.lastMessageAt, { dateStyle: "short", timeStyle: "medium" })}</p></div>
      <span className={`support-status ${ticket.status === "NEW" ? "is-new" : ""}`}>{statusLabel(ticket.status)}</span>
    </Link>)}</div>}
  </main>;
}
