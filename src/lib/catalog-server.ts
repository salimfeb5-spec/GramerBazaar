import { prisma } from "@/lib/prisma";
import { categories as demoCategories, products as demoProducts, type Product } from "@/lib/catalog";
import { heroSlideImageUrl, productImageUrl, vendorLogoUrl } from "@/lib/media-urls";
import { defaultHeroSlides } from "@/lib/default-hero-slides";
import { variantAttributes } from "@/lib/product-variants";
import { productDescriptionText } from "@/lib/rich-text";
import { promoBadgeLabel } from "@/lib/promo-badge";
import { getFeaturedSlots } from "@/lib/home-settings";

/**
 * Homepage product rails, each at most 8 products, picked on the server so the page ships only the
 * products it shows (not the whole catalog) to the browser.
 */
export type HomepageRails = { featured: Product[]; bestSellers: Product[]; newArrivals: Product[]; bangladeshi: Product[]; recommended: Product[] };

const RAIL_SIZE = 8;
/** Homepage Featured products: 15 cards on desktop (3 rows of 5). */
export const FEATURED_RAIL_SIZE = 15;
/** Homepage New Arrivals: the 15 newest products (5 × 3 on desktop). */
export const NEW_ARRIVALS_SIZE = 15;
const bangladeshiPattern = /bangladesh|rajshahi|dhaka|sylhet|panjabi|jamdani|nakshi|tangail|hilsa|jute|desi/i;

export function homepageRails(products: Product[], featuredSlots: Array<string | null> = []): HomepageRails {
  // Admin → Homepage management → 15 Featured slots in slot order (live products only), then other
  // Featured-badged products, then the newest live products, up to 15 cards.
  const byId = new Map(products.map((product) => [product.id, product]));
  const slotted = [...new Set(featuredSlots.filter((id): id is string => Boolean(id)))].map((id) => byId.get(id)).filter((product): product is Product => Boolean(product) && product!.status !== "SOLD");
  const featured: Product[] = [];
  const seen = new Set<string>();
  const add = (list: Product[]) => { for (const product of list) { if (featured.length >= FEATURED_RAIL_SIZE) return; if (!seen.has(product.id) && product.status !== "SOLD") { seen.add(product.id); featured.push(product); } } };
  add(slotted);
  add(products.filter((product) => product.badge === "Featured"));
  add([...products].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")));
  return {
    featured,
    bestSellers: products.filter((product) => (product.sold ?? 0) > 0).sort((a, b) => (b.sold ?? 0) - (a.sold ?? 0)).slice(0, RAIL_SIZE),
    // 15 newest products (5 × 3 on desktop), separate from Featured.
    newArrivals: products.filter((product) => product.createdAt && product.status !== "SOLD").sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")).slice(0, NEW_ARRIVALS_SIZE),
    bangladeshi: products.filter((product) => bangladeshiPattern.test(`${product.name} ${product.description}`)).slice(0, RAIL_SIZE),
    recommended: products.filter((product) => product.reviewCount > 0).sort((a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount).slice(0, RAIL_SIZE)
  };
}

export type HomepageData = {
  rails: HomepageRails;
  categories: { name: string; slug: string; icon: string; count: string; nameBn?: string | null }[];
  vendors: { name: string; slug: string; logo?: string; description: string; productCount: number; rating: number; reviewCount: number; yearsActive: number }[];
  reviews: { id: string; rating: number; title: string; body: string; customer: string; product: string; productSlug: string; store: string | null; storeSlug: string | null }[];
  heroSlides: HeroSlideData[];
};

export type HeroSlideData = {
  id: string;
  title: string;
  subtitle: string;
  buttonText: string;
  buttonLink: string;
  image: string;
};

export const demoHeroSlides: HeroSlideData[] = defaultHeroSlides.map((slide, index) => ({ id: `demo-slide-${index + 1}`, ...slide }));

export async function getCatalogProducts(): Promise<Product[]> {
  if (!process.env.DATABASE_URL) return demoProducts;

  const [records, soldRows] = await Promise.all([prisma.product.findMany({
    where: {
      isApproved: true,
      OR: [
        { status: "ACTIVE", isActive: true, stock: { gt: 0 } },
        { status: "SOLD", isActive: true }
      ]
    },
    select: {
      id: true,
      slug: true,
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
      vendorId: true,
      vendor: { select: { name: true, slug: true, isApproved: true, user: { select: { imageType: true, updatedAt: true } } } },
      category: { select: { name: true } },
      categoryId: true,
      subcategory: { select: { slug: true, categoryId: true, isActive: true } },
      reviews: { where: { status: "APPROVED" }, select: { rating: true } }
    },
    orderBy: [{ isFeatured: "desc" }, { createdAt: "desc" }]
  }), prisma.orderItem.groupBy({ by: ["productId"], where: { order: { paymentStatus: "PAID" } }, _sum: { quantity: true } })]);
  const soldByProduct = new Map(soldRows.map((row) => [row.productId, row._sum.quantity ?? 0]));
  const vendorRatings = new Map<string, { total: number; count: number }>();
  for (const product of records) {
    if (!product.vendorId) continue;
    const entry = vendorRatings.get(product.vendorId) ?? { total: 0, count: 0 };
    for (const review of product.reviews) { entry.total += review.rating; entry.count += 1; }
    vendorRatings.set(product.vendorId, entry);
  }
  const vendorRating = (vendorId: string | null) => {
    const entry = vendorId ? vendorRatings.get(vendorId) : undefined;
    return entry?.count ? { rating: entry.total / entry.count, count: entry.count } : { rating: 0, count: 0 };
  };
  return records.map((product) => ({
    id: product.id,
    slug: product.slug,
    name: product.name,
    description: productDescriptionText(product.description),
    category: product.category.name,
    price: Number(product.price),
    compareAt: product.compareAt === null ? null : Number(product.compareAt),
    subcategory: product.subcategory && product.subcategory.isActive && product.subcategory.categoryId === product.categoryId ? product.subcategory.slug : null,
    rating: product.reviews.length
      ? product.reviews.reduce((sum, review) => sum + review.rating, 0) / product.reviews.length
      : 0,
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
    vendorName: product.vendor?.name,
    vendorSlug: product.vendor?.slug,
    vendorLogo: product.vendor?.isApproved ? vendorLogoUrl(product.vendor.slug, product.vendor.user.imageType, product.vendor.user.updatedAt) : undefined,
    vendorRating: vendorRating(product.vendorId).rating,
    vendorReviewCount: vendorRating(product.vendorId).count,
    sold: soldByProduct.get(product.id) ?? 0,
    createdAt: product.createdAt.toISOString(),
    ...(product.status === "SOLD" ? { badge: "SOLD" } : product.isFeatured ? { badge: "Featured" } : {})
  }));
}

export async function getHomepageData(): Promise<HomepageData> {
  const [products, featuredSlots] = await Promise.all([getCatalogProducts(), getFeaturedSlots()]);
  if (!process.env.DATABASE_URL) {
    return {
      rails: homepageRails(products, featuredSlots),
      categories: demoCategories,
      vendors: [],
      reviews: [],
      heroSlides: demoHeroSlides
    };
  }

  const [categoryRecords, vendorRecords, reviewRecords, heroSlideRecords] = await Promise.all([
    prisma.category.findMany({
      select: { name: true, slug: true, nameBn: true, _count: { select: { products: { where: { isApproved: true, OR: [{ status: "ACTIVE", isActive: true, stock: { gt: 0 } }, { status: "SOLD", isActive: true }] } } } } },
      orderBy: [{ isFeatured: "desc" }, { name: "asc" }]
    }),
    prisma.vendor.findMany({
      where: { isApproved: true },
      // Public homepage data only (no payout / address columns).
      select: { name: true, slug: true, description: true, createdAt: true, user: { select: { imageType: true, updatedAt: true } }, products: { where: { isApproved: true, OR: [{ status: "ACTIVE", isActive: true, stock: { gt: 0 } }, { status: "SOLD", isActive: true }] }, select: { id: true, reviews: { where: { status: "APPROVED" }, select: { rating: true } } } } },
      orderBy: [{ isFeatured: "desc" }, { name: "asc" }],
      take: 6
    }),
    // Real, approved customer reviews only: best ratings first (5★), newest first.
    prisma.review.findMany({
      where: { status: "APPROVED", body: { not: null }, product: { isApproved: true, deletedAt: null } },
      include: { user: { select: { name: true } }, product: { select: { name: true, slug: true, vendor: { select: { name: true, slug: true } } } } },
      orderBy: [{ rating: "desc" }, { createdAt: "desc" }],
      take: 3
    }),
    prisma.heroSlide.findMany({
      where: { isActive: true },
      select: { id: true, title: true, subtitle: true, buttonText: true, buttonLink: true, image: true },
      orderBy: { sortOrder: "asc" },
      take: 10
    })
  ]);
  const iconBySlug = new Map(demoCategories.map((category) => [category.slug, category.icon]));

  return {
    rails: homepageRails(products, featuredSlots),
    // Popular categories: featured first, then A-Z; Miscellaneous always last.
    categories: [...categoryRecords.filter((category) => category.slug !== "miscellaneous").slice(0, 8), ...categoryRecords.filter((category) => category.slug === "miscellaneous")].map((category) => ({
      name: category.name,
      slug: category.slug,
      nameBn: category.nameBn,
      icon: iconBySlug.get(category.slug) ?? "✳",
      count: `${category._count.products} finds`
    })),
    vendors: vendorRecords.filter((vendor) => vendor.products.length).map((vendor) => ({
      name: vendor.name,
      slug: vendor.slug,
      logo: vendorLogoUrl(vendor.slug, vendor.user.imageType, vendor.user.updatedAt),
      description: vendor.description ?? "Independent maker and local shop.",
      productCount: vendor.products.length,
      ...(() => {
        const ratings = vendor.products.flatMap((product) => product.reviews.map((review) => review.rating));
        return { rating: ratings.length ? ratings.reduce((sum, value) => sum + value, 0) / ratings.length : 0, reviewCount: ratings.length };
      })(),
      yearsActive: Math.max(0, Math.floor((Date.now() - vendor.createdAt.getTime()) / (365.25 * 24 * 3600 * 1000)))
    })),
    reviews: reviewRecords.map((review) => ({
      id: review.id,
      rating: review.rating,
      title: review.title ?? "A lovely find",
      body: review.body ?? "",
      customer: review.user.name ?? "Customer",
      product: review.product.name,
      productSlug: review.product.slug,
      store: review.product.vendor?.name ?? null,
      storeSlug: review.product.vendor?.slug ?? null
    })),
    heroSlides: heroSlideRecords.length
      ? heroSlideRecords.map((slide) => ({ ...slide, image: heroSlideImageUrl(slide.id, slide.image) }))
      : demoHeroSlides
  };
}

/** Customer-facing subcategory chips: active subcategories with their main category's name. */
export type StorefrontSubcategory = { slug: string; name: string; nameBn: string | null; category: string };
export async function getStorefrontSubcategories(): Promise<StorefrontSubcategory[]> {
  if (!process.env.DATABASE_URL) return [];
  const rows = await prisma.subcategory.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { slug: true, name: true, nameBn: true, category: { select: { name: true } } }
  });
  return rows.map((row) => ({ slug: row.slug, name: row.name, nameBn: row.nameBn, category: row.category.name }));
}

/** Main categories for storefront navigation chips: A-Z, Miscellaneous last. */
export async function getStorefrontCategories(): Promise<{ name: string; slug: string; nameBn: string | null }[] | undefined> {
  if (!process.env.DATABASE_URL) return undefined;
  const rows = await prisma.category.findMany({ select: { name: true, slug: true, nameBn: true }, orderBy: { name: "asc" } });
  return [...rows.filter((row) => row.slug !== "miscellaneous"), ...rows.filter((row) => row.slug === "miscellaneous")];
}
