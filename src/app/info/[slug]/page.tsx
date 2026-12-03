import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, BookOpen } from "lucide-react";
import { AnalyticsConsentButton } from "@/components/AnalyticsConsentButton";
import { InformationSearch } from "@/components/InformationSearch";
import { informationPages } from "@/lib/information-pages";
import { pageMetadata } from "@/lib/seo";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return Object.keys(informationPages).map((slug) => ({ slug }));
}

async function baseGenerateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const page = informationPages[slug];
  if (!page) return {};
  return pageMetadata({ title: page.title, description: page.description, path: `/info/${slug}` });
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata(await baseGenerateMetadata(props), createTranslator(locale), locale);
}

export default async function InformationPage({ params }: Props) {
  const t = await getT();
  const { slug } = await params;
  const page = informationPages[slug];
  if (!page) notFound();

  return <main className="subpage information-page">
    <nav className="information-breadcrumb" aria-label={t("Breadcrumb")}><Link href="/">{t("Home")}</Link><span aria-hidden="true">/</span><span aria-current="page">{page.title}</span></nav>
    <header className="information-hero">
      <span className="eyebrow"><BookOpen size={16} aria-hidden="true" />{" "}{t("GramerBazaar")}</span>
      <h1>{page.title}</h1><p>{page.intro}</p>
    </header>
    {slug === "faq" || slug === "help" ? <InformationSearch sections={page.sections} isFaq={slug === "faq"} /> :
      <div className="information-sections">{page.sections.map((section) => <section className="information-card" key={section.heading}>
        <h2>{section.heading}</h2>{section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      </section>)}</div>}
    {slug === "cookies" && <div className="information-action"><AnalyticsConsentButton /></div>}
    <aside className="information-contact"><div><h2>{t("Need more help?")}</h2><p>{t("Our support team is here to help with marketplace questions.")}</p></div><Link className="button-primary" href="/help">{t("Contact support")}{" "}<ArrowRight size={16} aria-hidden="true" /></Link></aside>
  </main>;
}
