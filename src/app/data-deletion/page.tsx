import type { Metadata } from "next";
import Link from "next/link";
import { deletionStatus } from "@/lib/meta-compliance";
import { prisma } from "@/lib/prisma";
import { pageMetadata } from "@/lib/seo";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";

export const dynamic = "force-dynamic";
export const metadata: Metadata = pageMetadata({ title: "Data Deletion", description: "How to delete the Facebook and Instagram data GramerBazaar holds.", path: "/data-deletion" });

const statusText: Record<string, string> = {
  COMPLETED: "Completed. The Meta connection, access tokens and Meta user ID were removed.",
  NO_DATA: "Completed. We held no Meta data for this account.",
  PENDING: "In progress. Check again shortly.",
  FAILED: "We could not finish this request automatically. Please contact support and quote your confirmation code."
};

export default async function DataDeletionPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code } = await searchParams;
  const request = code ? await deletionStatus(prisma, code) : null;
  return <main className="subpage information-page">
    <header className="information-hero"><h1>Data deletion</h1><p>How to delete the Facebook and Instagram data GramerBazaar holds.</p></header>
    {code && <section className="information-card" role="status">
      <h2>Deletion request</h2>
      {request ? <><p>Confirmation code: <strong>{code}</strong></p><p>{statusText[request.status] ?? request.status}</p><p>Requested {request.createdAt.toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE })}{request.completedAt ? ` · completed ${request.completedAt.toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE })}` : ""}.</p></> : <p>No request found for that confirmation code.</p>}
    </section>}
    <section className="information-card">
      <h2>What we hold</h2>
      <p>If a marketplace administrator connected Meta, we hold their Meta user ID, the connected Page and Instagram account IDs and names, and encrypted access tokens. We do not hold Meta data about shoppers, vendors or affiliates.</p>
    </section>
    <section className="information-card">
      <h2>How to delete it</h2>
      <p>Remove GramerBazaar under Settings &amp; privacy → Settings → Apps and Websites (Facebook) or Apps and Websites (Instagram), then choose to delete the data. Meta notifies us and we remove the tokens, Page connections and your Meta user ID, then show a confirmation code here.</p>
      <p>You can also <Link href="/help">contact support</Link> to request deletion. See the <Link href="/info/privacy">Privacy Policy</Link> for details.</p>
    </section>
  </main>;
}
