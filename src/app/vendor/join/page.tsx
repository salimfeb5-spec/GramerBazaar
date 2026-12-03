import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck, Globe2, Headset, Store, UploadCloud } from "lucide-react";
import { VendorJoinForm, type JoinViewer } from "@/components/VendorJoinForm";
import { auth } from "@/lib/auth";
import { getCommissionRate } from "@/lib/commission";
import { prisma } from "@/lib/prisma";
import { SellingSteps } from "@/components/SellingSteps";
import { redirect } from "next/navigation";
import { resolveSellDestination } from "@/lib/vendor-onboarding";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata({
  title: "Sell on GramerBazaar for free | Open your shop",
  description: "Create your seller account and list your first product in one step. No monthly fee, no website needed — reach customers across Bangladesh.",
  robots: { index: true, follow: true },
  alternates: { canonical: "/vendor/join" }
}, createTranslator(locale), locale);
}

const perks = [
  { icon: BadgeCheck, text: "No monthly fee" },
  { icon: Store, text: "No website needed" },
  { icon: UploadCloud, text: "Upload products easily" },
  { icon: Globe2, text: "Reach customers nationwide" },
  { icon: Headset, text: "Admin support available" }
];

/** One-page vendor onboarding: account (left) + first product (right); stacked on phones. */
export default async function VendorJoinPage() {
  const t = await getT();
  const session = await auth();
  const role = session?.user?.id ? session.user.role : null;
  const banner = <section className="join-banner" aria-labelledby="join-title">
    <div>
      <span className="eyebrow">{t("Become a seller")}</span>
      <h1 id="join-title">{t("Sell Across Bangladesh for")}{" "}<span>{t("FREE")}</span></h1>
      <p>{t("Create your account and list your first product on one page. It takes about 5 minutes.")}</p>
    </div>
    <ul className="join-perks">{perks.map(({ icon: Icon, text }) => <li key={text}><Icon size={20} aria-hidden="true" /><span>{t(text)}</span></li>)}</ul>
  </section>;

  // Sellers (or customers who already completed a seller profile) never see onboarding again.
  if (role === "VENDOR" || (role === "CUSTOMER" && session?.user?.id && await prisma.vendor.findUnique({ where: { userId: session.user.id }, select: { id: true } }))) {
    redirect(await resolveSellDestination(session?.user?.id, role));
  }
  if (role && role !== "CUSTOMER") {
    return <main className="subpage join-page">{banner}
      <section className="join-card join-message">
        <h2>{role === "VENDOR" ? t("You already have a seller account") : t("This account cannot open a shop")}</h2>
        <p>{role === "VENDOR" ? t("Add new products from your Vendor Dashboard.") : t("Sign out and create a seller account with a different email.")}</p>
        {role === "VENDOR" ? <Link className="button-primary" href="/vendor">{t("Open Vendor Dashboard")}</Link> : <Link className="button-outline" href="/">{t("Back to the store")}</Link>}
      </section>
    </main>;
  }

  const [categories, commissionRate, account] = await Promise.all([
    prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    getCommissionRate(),
    session?.user?.id ? prisma.user.findUnique({ where: { id: session.user.id }, select: { name: true, email: true } }) : null
  ]);
  const viewer: JoinViewer = account ? { kind: "customer", name: account.name ?? "", email: account.email ?? "" } : { kind: "guest" };
  const oauth = {
    google: Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()),
    facebook: Boolean(process.env.FACEBOOK_CLIENT_ID?.trim() && process.env.FACEBOOK_CLIENT_SECRET?.trim())
  };
  return <main className="subpage join-page">
    {banner}
    <SellingSteps />
    <VendorJoinForm categories={categories} viewer={viewer} commissionRate={commissionRate} oauth={oauth} />
  </main>;
}
