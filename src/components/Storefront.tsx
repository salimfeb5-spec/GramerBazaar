"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight, BadgeCheck, Star } from "lucide-react";
import { ProductCard } from "@/components/ProductCard";
import { HeroCarousel } from "@/components/HeroCarousel";
import { DeliverySteps } from "@/components/DeliverySteps";
import { VendorLogo } from "@/components/VendorLogo";
import type { HomepageData } from "@/lib/catalog-server";
import type { Product } from "@/lib/catalog";
import { useI18n } from "@/components/I18nProvider";
import { categoryLabel } from "@/lib/i18n/categories";

const categoryImages: Record<string, string> = {
  "home-living": "https://images.unsplash.com/photo-1616486338812-3dadae4b4ace?auto=format&fit=crop&w=600&q=80",
  fashion: "https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=600&q=80",
  electronics: "https://images.unsplash.com/photo-1606220945770-b5b6c2c55bf1?auto=format&fit=crop&w=600&q=80",
  "beauty-care": "https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?auto=format&fit=crop&w=600&q=80",
  "food-grocery": "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=600&q=80",
  "artisan-finds": "https://images.unsplash.com/photo-1452860606245-08befc0ff44b?auto=format&fit=crop&w=600&q=80",
  books: "https://images.unsplash.com/photo-1512820790803-83ca734da794?auto=format&fit=crop&w=600&q=80"
};

type Rail = { id: string; eyebrow: string; title: string; text: string; href: string; link: string; products: Product[] };

export function Storefront({ rails: { featured: featuredProducts, bestSellers, newArrivals, bangladeshi, recommended }, categories: homepageCategories, vendors, reviews, heroSlides }: HomepageData) {
  const { t, locale } = useI18n();
  const rails: Rail[] = [
    { id: "featured", eyebrow: "Picked for you", title: "Featured products", text: "Hand-picked by the GramerBazaar team.", href: "/search", link: "Shop everything", products: featuredProducts },
    { id: "best-sellers", eyebrow: "Most loved", title: "Best sellers", text: "What shoppers keep ordering.", href: "/search", link: "See all", products: bestSellers },
    { id: "new-arrivals", eyebrow: "Just landed", title: "New arrivals", text: "Fresh finds from our vendors.", href: "/search", link: "Explore new", products: newArrivals },
    { id: "bangladeshi-favorites", eyebrow: "From home to your home", title: "Bangladeshi favorites", text: "Authentic products people look for.", href: "/search?q=bangladeshi", link: "Browse more", products: bangladeshi },
    { id: "recommended", eyebrow: "Top rated", title: "Recommended for you", text: "Highest-rated products from real reviews.", href: "/search", link: "Browse top rated", products: recommended }
  ].filter((rail) => rail.products.length);

  return (
    <>
      <HeroCarousel slides={heroSlides} />
      <DeliverySteps />
      <section className="section-wrap" id="categories">
        <div className="section-heading"><div><span className="eyebrow">{t("Shop by category")}</span><h2>{t("Popular categories")}</h2></div><Link className="section-link" href="/search">{t("All categories")} <ArrowRight size={14} /></Link></div>
        <div className="category-grid">{homepageCategories.map((category) => <Link className="category-tile" href={`/categories/${encodeURIComponent(category.slug)}`} key={category.slug}>
          <span className="category-media">{categoryImages[category.slug] ? <Image src={categoryImages[category.slug]} alt="" fill sizes="(max-width: 600px) 46vw, 18vw" /> : null}<span className="category-icon" aria-hidden="true">{category.icon}</span></span>
          <strong>{categoryLabel(category.slug, category.name, locale, category.nameBn)}</strong><span className="category-count">{/^\d+ finds$/.test(category.count) ? t("{count} finds", { count: category.count.split(" ")[0] }) : t(category.count)}</span>
        </Link>)}</div>
      </section>
      {rails.slice(0, 1).map((rail) => <ProductRail key={rail.id} rail={rail} />)}
      {rails.slice(1).map((rail) => <ProductRail key={rail.id} rail={rail} />)}
      <section className="section-wrap">
        <div className="section-heading"><div><span className="eyebrow">{t("People behind the products")}</span><h2>{t("Featured vendors")}</h2><p>{t("Meet the independent shops in our community.")}</p></div><Link className="section-link" href="/vendors">{t("All vendors")} <ArrowRight size={14} /></Link></div>
        {!vendors.length ? <div className="empty-state">{t("Our featured shops are coming soon.")}</div> :
          <div className="vendor-grid">{vendors.map((vendor) => <article className="vendor-card" key={vendor.slug}>
            <div className="vendor-card-top">
              <VendorLogo name={vendor.name} src={vendor.logo} />
              <div><h3>{vendor.name}</h3><span className="vendor-verified"><BadgeCheck size={13} aria-hidden="true" />{t("Verified vendor")}</span></div>
            </div>
            <p>{vendor.description}</p>
            <dl className="vendor-stats">
              <div><dt>{t("Rating")}</dt><dd>{vendor.reviewCount ? <><Star size={12} fill="currentColor" aria-hidden="true" /> {t.digits(vendor.rating.toFixed(1))}</> : t("New")}</dd></div>
              <div><dt>{t("Products")}</dt><dd>{t.num(vendor.productCount)}</dd></div>
              <div><dt>{t("Active")}</dt><dd>{vendor.yearsActive >= 1 ? t(vendor.yearsActive > 1 ? "{count} yrs" : "{count} yr", { count: vendor.yearsActive }) : t("New shop")}</dd></div>
            </dl>
            <Link className="button-outline" href={`/vendors/${encodeURIComponent(vendor.slug)}`}>{t("Visit Store")} <ArrowRight size={14} aria-hidden="true" /></Link>
          </article>)}</div>}
      </section>
      <section className="section-wrap">
        <div className="section-heading"><div><span className="eyebrow">{t("Kind words from our community")}</span><h2>{t("Customer reviews")}</h2></div></div>
        {!reviews.length ? <div className="empty-state">{t("Customer reviews will appear here as our community shares its finds.")}</div> :
          <div className="review-grid">{reviews.map((review) => <article className="review-card" key={review.id}>
            <div className="rating" aria-label={t("{rating} out of 5 stars", { rating: review.rating })}>{"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}</div>
            <h3>{review.title}</h3><p>{review.body}</p>
            <small className="review-card-meta"><strong>{review.customer}</strong>{" · "}<Link href={`/products/${review.productSlug}`}>{review.product}</Link>{review.store ? <>{" · "}{review.storeSlug ? <Link href={`/vendors/${review.storeSlug}`}>{review.store}</Link> : review.store}</> : null}</small>
          </article>)}</div>}
      </section>
    </>
  );
}

function ProductRail({ rail }: { rail: Rail }) {
  const { t } = useI18n();
  return <section className="section-wrap" id={rail.id}>
    <div className="section-heading"><div><span className="eyebrow">{t(rail.eyebrow)}</span><h2>{t(rail.title)}</h2><p>{t(rail.text)}</p></div><Link className="section-link" href={rail.href}>{t(rail.link)} <ArrowRight size={14} /></Link></div>
    <div className={rail.id === "featured" || rail.id === "new-arrivals" ? "product-grid product-grid-featured" : "product-grid"}>{rail.products.map((product) => <ProductCard key={product.id} product={product} />)}</div>
  </section>;
}
