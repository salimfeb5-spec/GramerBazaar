import type { Metadata } from "next";
import { MARKET_OG_LOCALE } from "@/lib/market";

export const siteName = "GramerBazaar";
export const homeTitle = "GramerBazaar | Online Marketplace in Bangladesh — Shop Local Sellers";
export const homeDescription = "Shop clothing, groceries, handmade crafts, electronics and more from trusted sellers across Bangladesh. Cash on delivery nationwide. Buy and sell easily on GramerBazaar.";
export const defaultOgImage = "/og-image-v2.jpg";
export const organizationLogo = "/icon-512.png?v=2";
const productionSiteUrl = "https://gramerbazaar.com";

export function siteUrl() {
  const configuredUrl = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
  if (process.env.NODE_ENV === "production") {
    if (configuredUrl && configuredUrl !== productionSiteUrl) {
      throw new Error(`NEXT_PUBLIC_SITE_URL must be ${productionSiteUrl} in production.`);
    }
    return productionSiteUrl;
  }
  return (configuredUrl || process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function absoluteUrl(path: string) {
  if (/^https?:\/\//i.test(path)) return path;
  return `${siteUrl()}${path.startsWith("/") ? path : `/${path}`}`;
}

// Search snippets show about 155-160 characters; cut on a word boundary and add an ellipsis.
export function snippet(text: string, max = 158) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40)).replace(/[\s,.;:-]+$/, "")}…`;
}

type PageSeo = {
  title: string;
  description: string;
  path: string;
  image?: string;
  type?: "website" | "article";
  absoluteTitle?: boolean;
  noindex?: boolean;
  other?: Record<string, string>;
};

export function pageMetadata({ title, description, path, image, type = "website", absoluteTitle = false, noindex = false, other }: PageSeo): Metadata {
  const fullTitle = absoluteTitle ? title : `${title} | ${siteName}`;
  const images = [{ url: image ?? defaultOgImage, alt: title }];
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    robots: noindex ? { index: false, follow: true } : { index: true, follow: true },
    openGraph: { type, siteName, title: fullTitle, description, url: path, locale: MARKET_OG_LOCALE, images },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: [images[0].url] },
    ...(other ? { other } : {})
  };
}

export const noIndexMetadata: Metadata = {
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } }
};

export function jsonLd(data: unknown) {
  // Escape "<" so a product or vendor name can never close the script tag.
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export function breadcrumbLd(items: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({ "@type": "ListItem", position: index + 1, name: item.name, item: absoluteUrl(item.path) }))
  };
}

/**
 * Metadata in the visitor's language: translates titles, descriptions and image alt text
 * (each " | " / " — " segment separately, so "Shops and Vendors | GramerBazaar" works) and sets
 * the Open Graph locale.
 */
export function localizeMetadata(metadata: Metadata, t: (text: string) => string, locale: "bn" | "en"): Metadata {
  const tr = (value: string) => {
    const whole = t(value);
    if (whole !== value || locale === "en") return whole;
    return value.split(/( \| | — )/).map((part) => (part === " | " || part === " — " ? part : t(part))).join("");
  };
  const visit = (value: unknown, key = ""): unknown => {
    if (typeof value === "string") return ["title", "description", "default", "absolute", "template", "alt"].includes(key) ? tr(value) : value;
    if (Array.isArray(value)) return value.map((item) => visit(item, key === "images" ? "" : key));
    if (value && typeof value === "object" && !(value instanceof URL)) {
      return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, ["robots", "alternates", "icons", "other", "verification"].includes(name) ? inner : visit(inner, name)]));
    }
    return value;
  };
  const localized = visit(metadata) as Metadata;
  if (localized.openGraph) localized.openGraph = { ...localized.openGraph, locale: locale === "bn" ? "bn_BD" : "en_BD", alternateLocale: locale === "bn" ? ["en_BD"] : ["bn_BD"] } as Metadata["openGraph"];
  return localized;
}
