import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { SupportForm } from "@/components/SupportForm";
import { Clock, Mail, MessageSquare } from "lucide-react";

export const metadata: Metadata = pageMetadata({ title: "Contact Us", description: "Contact GramerBazaar about orders, shipping, returns, payments or selling.", path: "/help" });

export default async function HelpPage() {
  const session = await auth();
  return <main className="subpage information-page">
    <nav className="information-breadcrumb" aria-label="Breadcrumb"><Link href="/">Home</Link><span aria-hidden="true">/</span><span aria-current="page">Contact Us</span></nav>
    <header className="information-hero"><span className="eyebrow"><MessageSquare size={16} aria-hidden="true" /> We&apos;re here to help</span><h1>Contact Us</h1>
    <p>Tell us what&apos;s going on. Customers and sellers can submit a request to our support team.</p></header>
    <div className="information-sections information-grid contact-details">
      <section className="information-card"><h2><Mail size={18} aria-hidden="true" /> Customer Support</h2><p><a href="mailto:support@gramerbazaar.com">support@gramerbazaar.com</a></p><p>Business: <a href="mailto:business@gramerbazaar.com">business@gramerbazaar.com</a></p><p>Vendors: <a href="mailto:vendors@gramerbazaar.com">vendors@gramerbazaar.com</a></p></section>
      <section className="information-card"><h2><Clock size={18} aria-hidden="true" /> Support Hours</h2><p>Monday to Friday, 9:00 AM to 6:00 PM Eastern Time.</p><p>We aim to respond within 24 to 48 hours; response times may vary.</p></section>
    </div>
    <h2>Send a message</h2>
    {session?.user?.id && <p><Link className="button-outline" href="/support">View my tickets</Link></p>}
    <SupportForm signedIn={Boolean(session?.user?.id)} defaultName={session?.user?.name ?? ""} defaultEmail={session?.user?.email ?? ""} />
  </main>;
}
