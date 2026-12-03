import type { Metadata } from "next";
import Link from "next/link";
import { deletionStatus } from "@/lib/meta-compliance";
import { prisma } from "@/lib/prisma";
import { pageMetadata } from "@/lib/seo";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata(pageMetadata({ title: "Data Deletion", description: "How to delete the Facebook and Instagram data GramerBazaar holds.", path: "/data-deletion" }), createTranslator(locale), locale);
}

const statusText: Record<string, string> = {
  COMPLETED: "Completed. The Meta connection, access tokens and Meta user ID were removed.",
  NO_DATA: "Completed. We held no Meta data for this account.",
  PENDING: "In progress. Check again shortly.",
  FAILED: "We could not finish this request automatically. Please contact support and quote your confirmation code."
};

export default async function DataDeletionPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const t = await getT();
  const { code } = await searchParams;
  const request = code ? await deletionStatus(prisma, code) : null;
  return <main className="subpage information-page">
    <header className="information-hero"><h1>{t("Data deletion")}</h1><p>{t("How to delete the Facebook and Instagram data GramerBazaar holds.")}</p></header>
    {code && <section className="information-card" role="status">
      <h2>{t("Deletion request")}</h2>
      {request ? <><p>{t("Confirmation code:")}{" "}<strong>{code}</strong></p><p>{statusText[request.status] ?? request.status}</p><p>{t("Requested")}{" "}{t.date(request.createdAt, { timeZone: MARKET_TIMEZONE })}{request.completedAt ? ` · completed ${t.date(request.completedAt, { timeZone: MARKET_TIMEZONE })}` : ""}.</p></> : <p>{t("No request found for that confirmation code.")}</p>}
    </section>}
    <section className="information-card">
      <h2>{t("What we hold")}</h2>
      <p>{t("If a marketplace administrator connected Meta, we hold their Meta user ID, the connected Page and Instagram account IDs and names, and encrypted access tokens. We do not hold Meta data about shoppers, vendors or affiliates.")}</p>
    </section>
    <section className="information-card">
      <h2>{t("How to delete it")}</h2>
      <p>{t("Remove GramerBazaar under Settings & privacy → Settings → Apps and Websites (Facebook) or Apps and Websites (Instagram), then choose to delete the data. Meta notifies us and we remove the tokens, Page connections and your Meta user ID, then show a confirmation code here.")}</p>
      <p>{t("You can also")}{" "}<Link href="/help">{t("contact support")}</Link>{" "}{t("to request deletion. See the")}{" "}<Link href="/info/privacy">{t("Privacy Policy")}</Link>{" "}{t("for details.")}</p>
    </section>
  </main>;
}
