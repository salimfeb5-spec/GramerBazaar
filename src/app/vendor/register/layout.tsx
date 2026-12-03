import type { Metadata } from "next";
import { pageMetadata, siteName } from "@/lib/seo";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata(pageMetadata({ title: "Sell on GramerBazaar - Become a Vendor", description: `Open a shop on ${siteName} and sell clothing, groceries, handmade products and more to customers across Bangladesh.`, path: "/vendor/register" }), createTranslator(locale), locale);
}

export default function VendorRegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
