import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { SupportForm } from "@/components/SupportForm";
import { Clock, Mail, MessageSquare } from "lucide-react";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata(pageMetadata({ title: "Contact Us", description: "Contact GramerBazaar about orders, shipping, returns, payments or selling.", path: "/help" }), createTranslator(locale), locale);
}

export default async function HelpPage() {
  const t = await getT();
  const session = await auth();
  return <main className="subpage information-page">
    <nav className="information-breadcrumb" aria-label={t("Breadcrumb")}><Link href="/">{t("Home")}</Link><span aria-hidden="true">/</span><span aria-current="page">{t("Contact Us")}</span></nav>
    <header className="information-hero"><span className="eyebrow"><MessageSquare size={16} aria-hidden="true" />{" "}{t("We're here to help")}</span><h1>{t("Contact Us")}</h1>
    <p>{t("Tell us what's going on. Customers and sellers can submit a request to our support team.")}</p></header>
    <div className="information-sections information-grid contact-details">
      <section className="information-card"><h2><Mail size={18} aria-hidden="true" />{" "}{t("Customer Support")}</h2><p><a href="mailto:support@gramerbazaar.com">{t("support@gramerbazaar.com")}</a></p><p>{t("Business:")}{" "}<a href="mailto:business@gramerbazaar.com">{t("business@gramerbazaar.com")}</a></p><p>{t("Vendors:")}{" "}<a href="mailto:vendors@gramerbazaar.com">{t("vendors@gramerbazaar.com")}</a></p></section>
      <section className="information-card"><h2><Clock size={18} aria-hidden="true" />{" "}{t("Support Hours")}</h2><p>{t("Saturday to Thursday, 10:00 AM to 7:00 PM Bangladesh time.")}</p><p>{t("We aim to respond within 24 to 48 hours; response times may vary.")}</p></section>
    </div>
    <h2>{t("Send a message")}</h2>
    {session?.user?.id && <p><Link className="button-outline" href="/support">{t("View my tickets")}</Link></p>}
    <SupportForm signedIn={Boolean(session?.user?.id)} defaultName={session?.user?.name ?? ""} defaultEmail={session?.user?.email ?? ""} />
  </main>;
}
