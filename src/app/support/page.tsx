import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { categoryLabel, statusLabel } from "@/lib/support-categories";
import { noIndexMetadata } from "@/lib/seo";

export const metadata = { ...noIndexMetadata, title: "My support tickets", description: "View your support requests and their status." };

export default async function MySupportTicketsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=/support");
  const tickets = await prisma.supportTicket.findMany({
    where: { userId: session.user.id },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    select: { id: true, ticketNumber: true, subject: true, category: true, status: true, lastMessageAt: true }
  });
  return <main className="subpage">
    <nav className="information-breadcrumb" aria-label="Breadcrumb"><Link href="/">Home</Link><span aria-hidden="true">/</span><span aria-current="page">Support</span></nav>
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Support</span>
    <h1>My support tickets</h1>
    <p>Find answers in the <Link href="/info/help">Help Center</Link>, or contact <a href="mailto:support@gramerbazaar.com">support@gramerbazaar.com</a>. Live chat is not currently available.</p>
    <p><Link className="button-primary" href="/help">New request</Link></p>
    {!tickets.length ? <div className="empty-state">You haven&apos;t contacted support yet.</div> : <div style={{ display: "grid", gap: 12, marginTop: 15 }}>{tickets.map((ticket) => <Link className="portal-card support-row" href={`/support/${ticket.id}`} key={ticket.id}>
      <div><strong>{ticket.subject}</strong><p>{ticket.ticketNumber} · {categoryLabel(ticket.category)} · {ticket.lastMessageAt.toLocaleString()}</p></div>
      <span className="support-status">{statusLabel(ticket.status)}</span>
    </Link>)}</div>}
  </main>;
}
