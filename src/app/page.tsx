import { Storefront } from "@/components/Storefront";
import { getHomepageData } from "@/lib/catalog-server";
import { homeDescription, homeTitle, pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({ title: homeTitle, description: homeDescription, path: "/", absoluteTitle: true });
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const homepage = await getHomepageData();
  return <main className="page-shell"><h1 className="visually-hidden">GramerBazaar: online village marketplace for Bangladesh</h1><Storefront {...homepage} /></main>;
}
