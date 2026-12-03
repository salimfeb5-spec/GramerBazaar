import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { categoryLabel, statusLabel, supportCategories, supportStatuses } from "@/lib/support-categories";

export default async function AdminSupportPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; category?: string }> }) {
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace operations</span>
    <h1>Support Center</h1>
    <PortalNavigation type="admin" />
    <div className="portal-grid">{supportStatuses.map((value) => <div className="portal-card" key={value}><p>{statusLabel(value)}</p><strong style={{ fontSize: 24 }}>{counts.get(value) ?? 0}</strong></div>)}</div>
    <form className="support-filters" method="get">
      <label>Search<input name="q" defaultValue={q ?? ""} placeholder="Ticket, subject, name or email" /></label>
      <label>Status<select name="status" defaultValue={status ?? ""}><option value="">All</option>{supportStatuses.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select></label>
      <label>Category<select name="category" defaultValue={category ?? ""}><option value="">All</option>{supportCategories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <button className="button-primary" type="submit">Filter</button>
      <Link className="button-outline" href="/admin/support">Reset</Link>
    </form>
    {!tickets.length ? <div className="empty-state">No support tickets match.</div> : <div style={{ display: "grid", gap: 12 }}>{tickets.map((ticket) => <Link className={`portal-card support-row ${ticket.status === "NEW" ? "is-unread" : ""}`} href={`/admin/support/${ticket.id}`} key={ticket.id}>
      <div><strong>{ticket.status === "NEW" && <span aria-label="Unread">● </span>}{ticket.subject}</strong><p>{ticket.ticketNumber} · {ticket.name} ({ticket.email}) · {categoryLabel(ticket.category)} · {ticket.lastMessageAt.toLocaleString()}</p></div>
      <span className={`support-status ${ticket.status === "NEW" ? "is-new" : ""}`}>{statusLabel(ticket.status)}</span>
    </Link>)}</div>}
  </main>;
}
