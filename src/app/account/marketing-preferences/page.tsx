import { redirect } from "next/navigation";
import { MarketingPreferencesForm } from "@/components/MarketingPreferencesForm";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { noIndexMetadata } from "@/lib/seo";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";
import type { Metadata } from "next";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata({ ...noIndexMetadata, title: "Marketing preferences" }, createTranslator(locale), locale);
}

export default async function MarketingPreferencesPage() {
  const t = await getT();
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=/account/marketing-preferences");
  if (session.user.role !== "CUSTOMER") redirect("/account");
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { marketingEmailsEnabled: true } });
  if (!user) throw new Error("Customer account not found.");
  return <main className="subpage"><h1>{t("Marketing preferences")}</h1><MarketingPreferencesForm initialEnabled={user.marketingEmailsEnabled} /></main>;
}
