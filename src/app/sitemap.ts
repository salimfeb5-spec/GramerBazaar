import type { MetadataRoute } from "next";
import { categories as demoCategories, products as demoProducts } from "@/lib/catalog";
import { prisma } from "@/lib/prisma";
import { absoluteUrl } from "@/lib/seo";
import { informationPages } from "@/lib/information-pages";

export const dynamic = "force-dynamic";

type Entry = MetadataRoute.Sitemap[number];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const entry = (path: string, changeFrequency: Entry["changeFrequency"], priority: number, lastModified: Date = now): Entry => ({ url: absoluteUrl(path), lastModified, changeFrequency, priority });
  const staticRoutes: Entry[] = [
    entry("/", "daily", 1),
    entry("/search", "daily", 0.6),
    entry("/vendors", "daily", 0.7),
    entry("/help", "monthly", 0.4),
    ...Object.keys(informationPages).map((slug) => entry(`/info/${slug}`, "monthly", 0.4)),
    entry("/vendor/register", "monthly", 0.5)
  ];

  if (!process.env.DATABASE_URL) {
    return [
      ...staticRoutes,
      ...demoCategories.map((category) => entry(`/categories/${category.slug}`, "weekly", 0.8)),
      ...demoProducts.map((product) => entry(`/products/${encodeURIComponent(product.id)}`, "weekly", 0.6))
    ];
  }

  try {
    const [categories, products, vendors] = await Promise.all([
      prisma.category.findMany({ select: { slug: true } }),
      prisma.product.findMany({
        where: {
          isApproved: true,
          OR: [
            { status: "ACTIVE", isActive: true, stock: { gt: 0 } },
            { status: "SOLD", isActive: true }
          ]
        },
        select: { slug: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        take: 49000
      }),
      prisma.vendor.findMany({ where: { isApproved: true }, select: { slug: true, updatedAt: true }, orderBy: { updatedAt: "desc" } })
    ]);
    return [
      ...staticRoutes,
      ...categories.map((category) => entry(`/categories/${encodeURIComponent(category.slug)}`, "daily", 0.8)),
      ...products.map((product) => entry(`/products/${encodeURIComponent(product.slug)}`, "weekly", 0.6, product.updatedAt)),
      ...vendors.map((vendor) => entry(`/vendors/${encodeURIComponent(vendor.slug)}`, "weekly", 0.5, vendor.updatedAt))
    ];
  } catch (error) {
    // Serve the static routes rather than failing the whole sitemap when the database is unreachable.
    console.error("Could not load dynamic sitemap entries.", error);
    return staticRoutes;
  }
}