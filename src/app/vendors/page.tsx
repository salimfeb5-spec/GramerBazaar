import Link from "next/link";
import { prisma } from "@/lib/prisma";
import type { Metadata } from "next";
import { pageMetadata, siteName } from "@/lib/seo";
import { vendorLogoUrl } from "@/lib/media-urls";
import { VendorLogo } from "@/components/VendorLogo";

export const metadata: Metadata = pageMetadata({ title: "Shops and Vendors", description: `Meet trusted sellers and independent shops across Bangladesh on ${siteName}. Find clothing, groceries, handmade crafts, electronics and more.`, path: "/vendors" });


export default async function VendorsPage() {
  const vendors = process.env.DATABASE_URL ? await prisma.vendor.findMany({
    where: { isApproved: true },
    // Public page: select only what is shown. Never load payout / address columns here (they are
    // private, and a prerendered page must not depend on every Vendor column existing).
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      country: true,
      user: { select: { imageType: true, updatedAt: true } },
      products: {
        where: { isApproved: true, isActive: true, status: "ACTIVE", stock: { gt: 0 } },
        select: { id: true }
      }
    },
    orderBy: [{ isFeatured: "desc" }, { name: "asc" }]
  }) : [];

  return (
    <main className="subpage">
      <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Independent shops</span>
      <h1>Meet the vendors</h1>
      <p className="subpage-lead">Discover the makers and small businesses behind the Bazaar.</p>
      {vendors.length ? (
        <div className="portal-grid" style={{ marginTop: 24 }}>
          {vendors.map((vendor) => (
            <article className="portal-card" key={vendor.id}>
              <VendorLogo name={vendor.name} src={vendorLogoUrl(vendor.slug, vendor.user.imageType, vendor.user.updatedAt)} />
              <h2>{vendor.name}</h2>
              <p>{vendor.description ?? "An independent GramerBazaar shop."}</p>
              <p>{vendor.country} · {vendor.products.length} available {vendor.products.length === 1 ? "find" : "finds"}</p>
              <Link className="button-outline" href={`/vendors/${encodeURIComponent(vendor.slug)}`}>Visit shop</Link>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state" style={{ marginTop: 24 }}>Our vendor directory is getting ready. Please check back soon.</div>
      )}
    </main>
  );
}
