import Link from "next/link";
import { UnsubscribeForm } from "@/components/UnsubscribeForm";
import { noIndexMetadata } from "@/lib/seo";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";
import type { Metadata } from "next";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata({ ...noIndexMetadata, title: "Unsubscribe from marketing", referrer: "no-referrer" as const }, createTranslator(locale), locale);
}

export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const t = await getT();
  const { token } = await searchParams;
  return <main className="subpage"><h1>{t("Marketing emails")}</h1>
    <UnsubscribeForm token={token ?? ""} />
    <p><Link href="/account/marketing-preferences">{t("Manage preferences")}</Link></p>
  </main>;
}
