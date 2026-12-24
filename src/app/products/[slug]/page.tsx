import { dimensionRows, productDimensions } from "@/lib/product-dimensions";
import Image from "next/image";
import { TrackEvent } from "@/components/TrackEvent";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Star } from "lucide-react";
import { ProductCard } from "@/components/ProductCard";
import { ReviewForm } from "@/components/ReviewForm";
import { prisma } from "@/lib/prisma";
import { imageUrl, products } from "@/lib/catalog";
import { formatCurrency } from "@/lib/currency";
import { auth } from "@/lib/auth";
import { WishlistButton } from "@/components/WishlistButton";
import type { Metadata } from "next";
import { SimilarProductsAssistant } from "@/components/SimilarProductsAssistant";
import { ProductPurchase } from "@/components/ProductPurchase";
import { productImageUrl, productVideoUrl, vendorLogoUrl } from "@/lib/media-urls";
import { VendorLogo } from "@/components/VendorLogo";
import { ProductGallery, type ProductGalleryItem } from "@/components/ProductGallery";
import { ProductShare } from "@/components/ProductShare";
import { JsonLd } from "@/components/JsonLd";
import { isValidGtin } from "@/lib/google-merchant";
import { vendorSupportsPayPal } from "@/lib/vendor-payment-capability";
import { PAYPAL_UNAVAILABLE_PRODUCT_MESSAGE } from "@/lib/payment-availability-messages";
import { isPaymentMethodEnabled, isStripeConfigured } from "@/lib/checkout-payment-config";
import { absoluteUrl, breadcrumbLd, pageMetadata, siteName, snippet } from "@/lib/seo";
import { reviewMediaUrl } from "@/lib/review-media";
import { ReviewMedia } from "@/components/ReviewMedia";
import { variantAttributes } from "@/lib/product-variants";
import { productDescriptionHtml, productDescriptionSummary, productDescriptionText } from "@/lib/rich-text";
import { promoBadgeLabel } from "@/lib/promo-badge";
import { PromoBadge } from "@/components/PromoBadge";
import { MARKET_CURRENCY } from "@/lib/market";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";
import { deliveryOptionSelect, deliveryOptionViews } from "@/lib/delivery-options-server";

type ProductRouteProps = { params: Promise<{ slug: string }> };

async function baseGenerateMetadata({ params }: ProductRouteProps): Promise<Metadata> {
  const { slug } = await params;
  const demoMeta = () => {
    const demo = products.find((item) => item.id === slug);
    if (!demo) return { title: "Product not found", robots: { index: false, follow: false } } satisfies Metadata;
    return pageMetadata({ title: demo.name, description: demo.name, path: `/products/${demo.id}`, image: imageUrl(demo.image), absoluteTitle: true });
  };
  if (!process.env.DATABASE_URL) return demoMeta();
  const product = await prisma.product.findFirst({
    where: { OR: [{ slug }, { id: slug }], isActive: true, isApproved: true, status: { in: ["ACTIVE", "SOLD"] } },
    select: { id: true, slug: true, name: true, image: true, description: true }
  });
  if (!product) return { title: "Product not found", robots: { index: false, follow: false } };
  return pageMetadata({
    title: product.name,
    description: snippet(productDescriptionSummary(product.description) || product.name),
    path: `/products/${product.slug}`,
    image: absoluteUrl(imageUrl(productImageUrl(product.id, product.image))),
    absoluteTitle: true
  });
}

export async function generateMetadata(props: ProductRouteProps): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata(await baseGenerateMetadata(props), createTranslator(locale), locale);
}
export default async function ProductPage({ params }: ProductRouteProps) {
  const t = await getT();
  const { slug } = await params;
  const product = process.env.DATABASE_URL ? await prisma.product.findFirst({
    where: { OR: [{ slug }, { id: slug }], isActive: true, isApproved: true, status: { in: ["ACTIVE", "SOLD"] } },
    include: {
      category: true,
      vendor: { select: { name: true, slug: true, isApproved: true, paypalEmail: true, paypalVerifiedAt: true, isMarketplaceOwned: true, user: { select: { imageType: true, updatedAt: true } } } },
      reviews: { where: { status: "APPROVED" }, include: { user: { select: { name: true } }, media: true }, orderBy: { createdAt: "desc" } },
      media: { select: { id: true, type: true, position: true }, orderBy: { position: "asc" } },
      productVariants: { select: { id: true, size: true, color: true, attributes: true, sku: true, priceAdjustment: true, stock: true }, orderBy: [{ size: "asc" }, { color: "asc" }] },
      shippingOptions: { select: deliveryOptionSelect }
    }
  }) : null;
  // Demo catalog items exist only for local development without a database.
  const demo = process.env.DATABASE_URL ? undefined : products.find((item) => item.id === slug);
  if (!product && !demo) notFound();

  if (!product && demo) return <main className="subpage">
    <div className="cart-layout">
      <div className="product-detail-image"><Image src={imageUrl(demo.image, 1000)} alt={demo.name} fill sizes="(max-width: 700px) 100vw, 55vw" style={{ objectFit: "cover" }} /></div>
      <div><span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{demo.category}</span><h1>{demo.name}</h1><div className="rating">{demo.reviewCount ? <><Star size={13} fill="currentColor" /> {t.digits(demo.rating.toFixed(1))} <span>({t.num(demo.reviewCount)}{" "}{t("reviews)")}</span></> : <span>{t("No reviews yet")}</span>}</div><p className="subpage-lead">{demo.description}</p><div className="notice">{t("Demo catalog item. Add it to your bag to continue; the seeded PostgreSQL catalog enables live checkout and reviews.")}</div><ProductPurchase key={demo.id} product={demo} stock={20} /></div>
    </div>
    <h2 style={{ marginTop: 45 }}>{t("Reviews")}</h2><p className="subpage-lead">{t("Customer-submitted reviews appear after a delivered order.")}</p>
  </main>;

  if (!product) notFound();
  const session = await auth();
  const savedWishlistItem = session?.user?.id
    ? await prisma.wishlistItem.findUnique({ where: { userId_productId: { userId: session.user.id, productId: product.id } }, select: { id: true } })
    : null;
  const average = product.reviews.length ? product.reviews.reduce((sum, review) => sum + review.rating, 0) / product.reviews.length : 0;
  const related = await prisma.product.findMany({
    where: {
      categoryId: product.categoryId,
      isApproved: true,
      id: { not: product.id },
      OR: [
        { status: "ACTIVE", isActive: true, stock: { gt: 0 } },
        { status: "SOLD", isActive: true }
      ]
    },
    take: 4,
    select: {
      id: true,
      name: true,
      description: true,
      price: true,
      compareAt: true,
      image: true,
      variants: true,
      stock: true,
      shippingIncluded: true,
      promoBadge: true,
      productVariants: { select: { id: true, size: true, color: true, attributes: true, sku: true, priceAdjustment: true, stock: true } },
      category: { select: { name: true } },
      reviews: { where: { status: "APPROVED" }, select: { rating: true } }
    }
  });
  const descriptionText = productDescriptionText(product.description);
  const descriptionHtml = productDescriptionHtml(product.description);
  const descriptionSummary = productDescriptionSummary(product.description);
  const descriptionLead = snippet(descriptionSummary, 220);
  const cartProduct = {
    id: product.id,
    name: product.name,
    description: descriptionText,
    category: product.category.name,
    price: Number(product.price),
    compareAt: product.compareAt === null ? null : Number(product.compareAt),
    rating: average,
    reviewCount: product.reviews.length,
    dimensions: productDimensions(product),
    image: productImageUrl(product.id, product.image),
    variants: product.variants,
    variantInventory: product.productVariants.map((variant) => ({
      ...variant,
      attributes: variantAttributes(variant),
      priceAdjustment: variant.priceAdjustment === null ? null : Number(variant.priceAdjustment)
    })),
    status: product.status,
    ...(product.shippingOptions.length ? { deliveryOptions: deliveryOptionViews(product.shippingOptions) } : {})
  };
  const imageMedia = product.media.filter((media) => media.type === "IMAGE");
  const videoMedia = product.media.find((media) => media.type === "VIDEO");
  const mediaImages = product.images.length
    ? product.images.map((image, index) => productImageUrl(product.id, image, index, imageMedia[index]?.id))
    : [productImageUrl(product.id, product.image, 0, imageMedia[0]?.id)];
  const promoLabel = promoBadgeLabel(product.promoBadge);
  // The product video sits right after the main image so customers find it alongside the photos.
  const imageItems = mediaImages.map((src, index) => ({ type: "image" as const, src, alt: `${product.name} image ${index + 1}` }));
  const galleryItems: ProductGalleryItem[] = [
    ...imageItems.slice(0, 1),
    ...(product.video ? [{ type: "video" as const, src: productVideoUrl(product.id, product.video, videoMedia?.id), alt: `${product.name} video` }] : []),
    ...imageItems.slice(1)
  ];
  const productPath = `/products/${product.slug}`;
  const ageRange = ({ infant: [0, 1], toddler: [1, 5], kids: [5, 13], adult: [13, undefined] } as Record<string, [number, number | undefined]>)[product.ageGroup ?? ""];
  const audience = (product.gender || ageRange) ? {
    "@type": "PeopleAudience",
    ...(product.gender ? { suggestedGender: product.gender } : {}),
    ...(ageRange ? { suggestedMinAge: ageRange[0], ...(ageRange[1] !== undefined ? { suggestedMaxAge: ageRange[1] } : {}) } : {})
  } : null;
  const productSchema = {
    "@context": "https://schema.org",
    "@type": "Product",
    "@id": `${absoluteUrl(productPath)}#product`,
    name: product.name,
    description: snippet(descriptionText, 500),
    image: mediaImages.map((src) => absoluteUrl(src)),
    sku: product.sku ?? product.id,
    category: product.category.name,
    url: absoluteUrl(productPath),
    ...(product.vendor || product.brand ? { brand: { "@type": "Brand", name: product.brand?.trim() || product.vendor?.name } } : {}),
    ...(isValidGtin(product.barcode) ? { gtin: product.barcode } : {}),
    ...(audience ? { audience } : {}),
    ...(product.sku ? { mpn: product.sku } : {}),
    offers: {
      "@type": "Offer",
      url: absoluteUrl(productPath),
      priceCurrency: product.currency || MARKET_CURRENCY,
      price: Number(product.price).toFixed(2),
      itemCondition: "https://schema.org/NewCondition",
      availability: product.status === "SOLD" || product.stock <= 0 ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      ...(product.vendor ? { seller: { "@type": "Organization", name: product.vendor.name, url: absoluteUrl(`/vendors/${product.vendor.slug}`) } } : {})
    },
    ...(product.reviews.length ? { aggregateRating: { "@type": "AggregateRating", ratingValue: average.toFixed(1), reviewCount: product.reviews.length } } : {})
  };
  const crumbs = breadcrumbLd([{ name: "Home", path: "/" }, { name: product.category.name, path: `/categories/${product.category.slug}` }, { name: product.name, path: productPath }]);
  return <main className="subpage">
    <JsonLd data={[productSchema, crumbs]} />
    <div className="cart-layout">
      <div className="promo-badge-anchor"><ProductGallery items={galleryItems} productName={product.name} />{promoLabel && <PromoBadge label={promoLabel} placement="detail" />}</div>
      <div><span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{product.category.name}</span><h1>{product.name}</h1>{product.vendor?.isApproved && <Link className="product-vendor" href={`/vendors/${encodeURIComponent(product.vendor.slug)}`}><VendorLogo name={product.vendor.name} src={vendorLogoUrl(product.vendor.slug, product.vendor.user.imageType, product.vendor.user.updatedAt)} size={32} />{" "}{t("Sold by")}{" "}<strong>{product.vendor.name}</strong></Link>}<div className="rating"><Star size={13} fill="currentColor" /> {t.digits(average.toFixed(1))} <span>({t.num(product.reviews.length)}{" "}{t("reviews)")}</span></div><p className="subpage-lead">{descriptionLead}{descriptionHtml && (descriptionLead !== descriptionSummary || descriptionSummary !== descriptionText.replace(/\s+/g, " ").trim()) && <> <a href="#product-description">{t("Read full description")}</a></>}</p><p style={{ color: "#758078", fontSize: 11 }}>{product.status === "SOLD" ? t("Sold") : product.stock > 0 ? `${product.stock} available` : t("Currently out of stock")}</p><TrackEvent type="PRODUCT_VIEW" productId={product.id} /><ProductPurchase key={product.id} product={cartProduct} stock={product.stock} status={product.status} shippingIncluded={product.shippingIncluded} />{(() => {
        // Payment methods for this seller: PayPal / Venmo / Pay Later only with a verified PayPal account.
        const paypalOffered = isPaymentMethodEnabled("PAYPAL") && vendorSupportsPayPal(product.vendor);
        const methods = [...(isStripeConfigured() ? ["Card", "Apple Pay", "Google Pay"] : []), ...(paypalOffered ? ["PayPal", "Venmo", "Pay Later"] : [])];
        return <p className="product-payment-methods" style={{ fontSize: 12, color: "#5d6a62", margin: "6px 0" }}>{methods.length ? `Pay with ${methods.join(", ")}.` : null}{isPaymentMethodEnabled("PAYPAL") && !paypalOffered ? <><br />{PAYPAL_UNAVAILABLE_PRODUCT_MESSAGE}</> : null}</p>;
      })()}<WishlistButton productId={product.id} initialSaved={Boolean(savedWishlistItem)} signedIn={Boolean(session?.user?.id)} /><ProductShare productName={product.name} url={absoluteUrl(productPath)} price={t.money(Number(product.price))} description={descriptionText} image={absoluteUrl(mediaImages[0])} /></div>
    </div>
    {descriptionHtml && <section id="product-description" className="product-description-section" aria-labelledby="product-description-heading">
      <h2 id="product-description-heading">{t("Product description")}</h2>
      {/* Sanitized server-side by productDescriptionHtml (allowlisted tags, text-align only, no links/scripts). */}
      <div className="product-description" dangerouslySetInnerHTML={{ __html: descriptionHtml }} />
    </section>}
    {(() => {
      // Product size and package size are shown separately (package/weight help customers judge delivery).
      const rows = dimensionRows(product);
      return rows.length ? <section className="product-dimensions" aria-labelledby="product-dimensions-heading">
        <h2 id="product-dimensions-heading">{t("Size & shipping details")}</h2>
        <dl>{rows.map((row) => <div key={row.label}><dt>{t(row.label)}</dt><dd>{t.digits(row.value)}</dd></div>)}</dl>
      </section> : null;
    })()}
    {product.sku && <p>{t("SKU:")}{" "}{product.sku}</p>}
    <h2 style={{ marginTop: 45 }}>{t("Customer reviews")}</h2>
    {!product.reviews.length ? <p className="subpage-lead">{t("No reviews yet.")}</p> : <div style={{ display: "grid", gap: 12, margin: "15px 0 25px" }}>{product.reviews.map((review) => <article className="portal-card" key={review.id}><div className="rating"><Star size={12} fill="currentColor" /> {t.num(review.rating)}/5 · {review.user.name ?? t("Customer")}</div><h3>{review.title}</h3><p>{review.body}</p><ReviewMedia media={review.media.map((item) => ({ id: item.id, mediaType: item.mediaType, url: reviewMediaUrl(item) }))} /></article>)}</div>}
    <ReviewForm productId={product.id} />
    <SimilarProductsAssistant productId={product.id} name={product.name} description={descriptionText} />
    {!!related.length && <><h2 style={{ marginTop: 40 }}>{t("Similar finds from")}{" "}{product.category.name}</h2><div className="product-grid" style={{ marginTop: 15 }}>{related.map((item) => <ProductCard key={item.id} product={{
      id: item.id,
      name: item.name,
      description: productDescriptionText(item.description),
      category: item.category.name,
      price: Number(item.price),
      compareAt: item.compareAt === null ? null : Number(item.compareAt),
      stock: item.stock,
      shippingIncluded: item.shippingIncluded,
      promoBadge: promoBadgeLabel(item.promoBadge),
      rating: item.reviews.length ? item.reviews.reduce((sum, review) => sum + review.rating, 0) / item.reviews.length : 0,
      reviewCount: item.reviews.length,
      image: productImageUrl(item.id, item.image),
      variants: item.variants,
      variantInventory: item.productVariants.map((variant) => ({
        ...variant,
        attributes: variantAttributes(variant),
        priceAdjustment: variant.priceAdjustment === null ? null : Number(variant.priceAdjustment)
      }))
    }} />)}</div></>}
  </main>;
}
