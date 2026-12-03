import Link from "next/link";
import { AddressBook } from "@/components/AddressBook";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export default async function AddressesPage() {
  const session = await auth();
  if (!session?.user?.id) return <main className="subpage"><div className="empty-state">Sign in to manage delivery addresses.<p><Link className="button-primary" href="/login">Sign in</Link></p></div></main>;
  const addresses = await prisma.address.findMany({
    where: { userId: session.user.id },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }]
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Your account</span>
    <h1>Delivery addresses</h1>
    <p className="subpage-lead">Save the places you send your good finds.</p>
    <div style={{ marginTop: 24 }}><AddressBook addresses={addresses} /></div>
  </main>;
}
