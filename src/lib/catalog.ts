import type { ProductStatus } from "@/lib/product-status";
import type { DeliveryOptionView } from "@/lib/delivery-options";

export type Product = {
  id: string;
  /** URL slug (canonical product path); demo items have none and use the id. */
  slug?: string;
  name: string;
  description: string;
  category: string;
  price: number;
  /** Original Price (Product.compareAt): shown struck through with a discount badge when higher than price. */
  compareAt?: number | null;
  /** Subcategory slug (only when the product has an active subcategory of its own category). */
  subcategory?: string | null;
  rating: number;
  reviewCount: number;
  image: string;
  stock?: number;
  shippingIncluded?: boolean;
  /** Product (item) size, e.g. "20 × 10 × 5 cm" — shown in the cart and at checkout. Package size stays separate. */
  dimensions?: string | null;
  images?: string[];
  variants?: string[];
  variantInventory?: ProductVariant[];
  status?: ProductStatus;
  badge?: string;
  /** Vendor promotion label ("Clearance", "20% Offer", …), shown top-right on the card. */
  promoBadge?: string;
  vendorName?: string;
  vendorSlug?: string;
  vendorLogo?: string;
  vendorRating?: number;
  vendorReviewCount?: number;
  sold?: number;
  createdAt?: string;
  /** International delivery options (Express / Standard / Economy) with fees in BDT. */
  deliveryOptions?: DeliveryOptionView[];
};

/** Canonical storefront path for a product. */
export function productPath(product: Pick<Product, "id" | "slug">) {
  return `/products/${encodeURIComponent(product.slug || product.id)}`;
}

export type ProductVariant = {
  id: string;
  size?: string;
  color?: string;
  attributes?: Record<string, string>;
  sku?: string | null;
  priceAdjustment?: number | null;
  stock: number;
};

export const categories = [
  { name: "Home & Living", slug: "home-living", icon: "⌂", count: "1,240+" },
  { name: "Fashion", slug: "fashion", icon: "◈", count: "2,860+" },
  { name: "Electronics", slug: "electronics", icon: "⌁", count: "980+" },
  { name: "Beauty & Care", slug: "beauty-care", icon: "✿", count: "1,520+" },
  { name: "Food & Grocery", slug: "food-grocery", icon: "❋", count: "740+" },
  { name: "Artisan Finds", slug: "artisan-finds", icon: "✳", count: "620+" },
  { name: "Books", slug: "books", icon: "▤", count: "Coming soon" },
  /** Always last (homepage Popular categories, search chips). */
  { name: "Miscellaneous", slug: "miscellaneous", icon: "✦", count: "Coming soon" }
];

export const products: Product[] = [
  { id: "handwoven-jute-tote", name: "Handwoven Jute Tote", description: "A roomy, durable tote handwoven by local artisans from natural jute.", category: "Artisan Finds", price: 1250, rating: 0, reviewCount: 0, image: "photo-1544816155-12df9643f363", badge: "Bestseller" },
  { id: "terracotta-tea-set", name: "Terracotta Tea Set", description: "A handcrafted six-piece clay tea set with a warm, natural finish.", category: "Home & Living", price: 1850, rating: 0, reviewCount: 0, image: "photo-1578749556568-bc2c40e68b61" },
  { id: "cotton-panjabi", name: "Cotton Panjabi", description: "Breathable, soft cotton with subtle embroidery for everyday occasions.", category: "Fashion", price: 2200, rating: 0, reviewCount: 0, image: "photo-1598033129183-c4f50c736f10", badge: "New" },
  { id: "wireless-earbuds", name: "Wireless Earbuds", description: "Clear, balanced sound and a pocket-sized charging case for your commute.", category: "Electronics", price: 3490, rating: 0, reviewCount: 0, image: "photo-1606220945770-b5b6c2c55bf1" },
  { id: "neem-honey-soap", name: "Neem & Honey Soap", description: "A gentle, small-batch cleansing bar made with neem and local honey.", category: "Beauty & Care", price: 390, rating: 0, reviewCount: 0, image: "photo-1608248543803-ba4f8c70ae0b", badge: "Local favorite" },
  { id: "rajshahi-silk-scarf", name: "Rajshahi Silk Scarf", description: "A lightweight scarf woven in Rajshahi with a soft sheen and classic pattern.", category: "Fashion", price: 2750, rating: 0, reviewCount: 0, image: "photo-1601924994987-69e26d50dc26" },
  { id: "organic-masala-box", name: "Organic Masala Box", description: "A curated set of freshly ground Bangladeshi spices in reusable jars.", category: "Food & Grocery", price: 980, rating: 0, reviewCount: 0, image: "photo-1596040033229-a9821ebd058d" },
  { id: "brass-table-lamp", name: "Brass Table Lamp", description: "A timeless accent lamp shaped by local metalworkers for a cozy glow.", category: "Home & Living", price: 4200, rating: 0, reviewCount: 0, image: "photo-1507473885765-e6ed057f782c" }
];

export function imageUrl(image: string, width = 720) {
  if (!image) return "/assets/placeholder-product.svg";
  if (/^(https?:\/\/|\/|data:)/i.test(image)) return image;
  return `https://images.unsplash.com/${image}?auto=format&fit=crop&w=${width}&q=85`;
}
