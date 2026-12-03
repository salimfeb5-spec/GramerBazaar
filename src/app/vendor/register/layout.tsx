import type { Metadata } from "next";
import { pageMetadata, siteName } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({ title: "Sell on GramerBazaar - Become a Vendor", description: `Open a shop on ${siteName} and sell clothing, groceries, handmade products and more to customers across Bangladesh.`, path: "/vendor/register" });

export default function VendorRegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
