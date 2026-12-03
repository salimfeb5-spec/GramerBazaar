import { Storefront } from "@/components/Storefront";
import { getHomepageData } from "@/lib/catalog-server";
import { homeDescription, homeTitle, pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata(pageMetadata({ title: homeTitle, description: homeDescription, path: "/", absoluteTitle: true }), createTranslator(locale), locale);
}
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const t = await getT();
  const homepage = await getHomepageData();
  return <main className="page-shell"><h1 className="visually-hidden">{t("GramerBazaar: online village marketplace for Bangladesh")}</h1><Storefront {...homepage} /></main>;
}
