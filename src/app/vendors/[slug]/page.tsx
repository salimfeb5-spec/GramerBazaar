import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProductCard } from "@/components/ProductCard";
import { prisma } from "@/lib/prisma";
import { productImageUrl, vendorLogoUrl } from "@/lib/media-urls";
import { VendorLogo } from "@/components/VendorLogo";
import { JsonLd } from "@/components/JsonLd";
import { absoluteUrl, breadcrumbLd, pageMetadata, siteName, snippet } from "@/lib/seo";
import { variantAttributes } from "@/lib/product-variants";
import { productDescriptionText } from "@/lib/rich-text";
import { promoBadgeLabel } from "@/lib/promo-badge";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

type VendorRouteProps = { params: Promise<{ slug: string }> };

async function baseGenerateMetadata({ params }: VendorRouteProps): Promise<Metadata> {
  const { slug } = await params;
  const vendor = await prisma.vendor.findFirst({
    where: { slug, isApproved: true },
    select: { name: true, slug: true, description: true, city: true, state: true }
  });
  if (!vendor) return { title: "Shop not found", robots: { index: false, follow: false } };
  const place = [vendor.city, vendor.state].filter(Boolean).join(", ");
  return pageMetadata({
    title: `${vendor.name} - Shop on ${siteName}`,
    description: snippet(vendor.description ?? `Shop products from ${vendor.name}${place ? ` in ${place}` : ""}, a trusted vendor on ${siteName}. Browse South Asian products, fashion, groceries and more.`),
    path: `/vendors/${vendor.slug}`,
    absoluteTitle: true
  });
}

export async function generateMetadata(props: VendorRouteProps): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata(await baseGenerateMetadata(props), createTranslator(locale), locale);
}
export default async function VendorStorePage({ params }: VendorRouteProps) {
  const t = await getT();
  const { slug } = await params;
  const vendor = await prisma.vendor.findFirst({
    where: { slug, isApproved: true },
    // Public storefront: only displayed fields (no payout or private columns).
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      city: true,
      state: true,
      countryCode: true,
      user: { select: { imageType: true, updatedAt: true } },
      products: {
        where: {
          isApproved: true,
          OR: [
            { status: "ACTIVE", isActive: true, stock: { gt: 0 } },
            { status: "SOLD", isActive: true }
          ]
        },
        select: {
          id: true,
          name: true,
          description: true,
          price: true,
          compareAt: true,
          image: true,
          stock: true,
          shippingIncluded: true,
          promoBadge: true,
          variants: true,
          productVariants: { select: { id: true, size: true, color: true, attributes: true, sku: true, priceAdjustment: true, stock: true }, orderBy: [{ size: "asc" }, { color: "asc" }] },
          isFeatured: true,
          status: true,
          createdAt: true,
          category: { select: { name: true } },
          reviews: { where: { status: "APPROVED" }, select: { rating: true } }
        },
        orderBy: [{ isFeatured: "desc" }, { createdAt: "desc" }]
      }
    }
  });
  if (!vendor) notFound();

  const vendorPath = `/vendors/${slug}`;
  const vendorSchema = {
    "@context": "https://schema.org",
    "@type": "Store",
    "@id": `${absoluteUrl(vendorPath)}#store`,
    name: vendor.name,
    url: absoluteUrl(vendorPath),
    ...(vendor.description ? { description: snippet(vendor.description, 300) } : {}),
    ...(vendor.city || vendor.state ? { address: { "@type": "PostalAddress", addressLocality: vendor.city ?? undefined, addressRegion: vendor.state ?? undefined, addressCountry: vendor.countryCode } } : {}),
    parentOrganization: { "@id": absoluteUrl("/#organization") }
  };
  const crumbs = breadcrumbLd([{ name: "Home", path: "/" }, { name: "Shops", path: "/vendors" }, { name: vendor.name, path: vendorPath }]);
  return <main className="subpage">
    <JsonLd data={[vendorSchema, crumbs]} />
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Independent maker shop")}</span>
    <VendorLogo name={vendor.name} src={vendorLogoUrl(vendor.slug, vendor.user.imageType, vendor.user.updatedAt)} size={72} />
    <h1>{vendor.name}</h1>
    {vendor.description && <p className="subpage-lead">{vendor.description}</p>}
    <h2 style={{ marginTop: 32 }}>{t("Finds from this shop")}</h2>
    {!vendor.products.length ? <div className="empty-state">{t("This shop is getting its next finds ready.")}</div> :
      <div className="product-grid" style={{ marginTop: 16 }}>{vendor.products.map((product) => <ProductCard key={product.id} product={{
        id: product.id,
        name: product.name,
        description: productDescriptionText(product.description),
        category: product.category.name,
        price: Number(product.price),
        compareAt: product.compareAt === null ? null : Number(product.compareAt),
        rating: product.reviews.length ? product.reviews.reduce((sum, review) => sum + review.rating, 0) / product.reviews.length : 0,
        reviewCount: product.reviews.length,
        image: productImageUrl(product.id, product.image),
        stock: product.stock,
        shippingIncluded: product.shippingIncluded,
        promoBadge: promoBadgeLabel(product.promoBadge),
        variants: product.variants,
        variantInventory: product.productVariants.map((variant) => ({
          ...variant,
          attributes: variantAttributes(variant),
          priceAdjustment: variant.priceAdjustment === null ? null : Number(variant.priceAdjustment)
        })),
        status: product.status,
        vendorName: vendor.name,
        vendorSlug: vendor.slug,
        vendorLogo: vendorLogoUrl(vendor.slug, vendor.user.imageType, vendor.user.updatedAt),
        ...(product.status === "SOLD" ? { badge: "SOLD" } : product.isFeatured ? { badge: "Featured" } : {})
      }} />)}</div>}
  </main>;
}
