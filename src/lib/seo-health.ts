import type { PrismaClient } from "@prisma/client";
import { productDescriptionText } from "@/lib/rich-text";
import { siteUrl } from "@/lib/seo";

/**
 * Admin → Marketing → SEO Health: a read-only checklist of things that help Google understand the site.
 * It only reports; it never edits products. Passing every check does not guarantee any ranking.
 */
export type SeoCheck = { id: string; label: string; status: "ok" | "warn" | "fail"; detail: string; count?: number; examples?: Array<{ name: string; href: string }> };

const LIVE = { status: "ACTIVE" as const, isActive: true, isApproved: true, deletedAt: null };

export async function seoHealth(prisma: PrismaClient): Promise<SeoCheck[]> {
  const checks: SeoCheck[] = [];
  const base = siteUrl();
  checks.push({ id: "domain", label: "Canonical domain", status: base === "https://gramerbazaar.com" || process.env.NODE_ENV !== "production" ? "ok" : "fail", detail: `Canonical links, sitemap and Open Graph URLs use ${base}.` });
  checks.push({ id: "sitemap", label: "Sitemap and robots.txt", status: "ok", detail: "/sitemap.xml lists the home page, categories, live products and stores; /robots.txt points to it and blocks account, cart, checkout and dashboard pages." });
  checks.push({ id: "verification", label: "Google Search Console", status: process.env.GOOGLE_SITE_VERIFICATION ? "ok" : "warn", detail: process.env.GOOGLE_SITE_VERIFICATION ? "A site verification token is configured." : "No GOOGLE_SITE_VERIFICATION token is set. Verify the domain in Search Console (a DNS record also works) and submit /sitemap.xml." });

  const products = await prisma.product.findMany({ where: LIVE, select: { id: true, name: true, slug: true, description: true, image: true, categoryId: true, _count: { select: { media: true } } }, take: 5000 });
  const href = (product: { slug: string }) => `/products/${product.slug}`;
  const sample = <T extends { name: string; slug: string }>(rows: T[]) => rows.slice(0, 8).map((row) => ({ name: row.name, href: href(row) }));
  const shortDescription = products.filter((product) => productDescriptionText(product.description).replace(/\s+/g, " ").trim().length < 80);
  const noImage = products.filter((product) => !product.image && product._count.media === 0);
  const shortName = products.filter((product) => product.name.trim().length < 12);
  const longName = products.filter((product) => product.name.trim().length > 110);
  const byName = new Map<string, typeof products>();
  for (const product of products) { const key = product.name.trim().toLowerCase(); byName.set(key, [...(byName.get(key) ?? []), product]); }
  const duplicates = [...byName.values()].filter((group) => group.length > 1).flat();
  const add = (id: string, label: string, rows: typeof products, okText: string, warnText: string) => checks.push({ id, label, status: rows.length ? "warn" : "ok", count: rows.length, detail: rows.length ? warnText : okText, examples: sample(rows) });
  checks.push({ id: "products", label: "Live products", status: products.length ? "ok" : "warn", count: products.length, detail: products.length ? "Live, approved products are listed in the sitemap." : "No live products yet." });
  add("descriptions", "Product descriptions", shortDescription, "Every live product has a description of 80+ characters.", "These products have very short descriptions (under 80 characters). Clear, original descriptions help search and shoppers.");
  add("images", "Product images", noImage, "Every live product has an image.", "These products have no image.");
  add("short-names", "Product names too short", shortName, "Product names are descriptive.", "Short names (under 12 characters) say little to search engines; include the type, material or brand.");
  add("long-names", "Product names too long", longName, "No product name is over 110 characters.", "Very long names are cut off in search results.");
  add("duplicates", "Duplicate product names", duplicates, "No two live products share a name.", "Several live products share the same name; make each one distinct.");

  const categories = await prisma.category.findMany({ select: { name: true, slug: true, nameBn: true, _count: { select: { products: { where: LIVE } } } } });
  const emptyCategories = categories.filter((category) => category._count.products === 0);
  checks.push({ id: "categories", label: "Categories with products", status: emptyCategories.length ? "warn" : "ok", count: emptyCategories.length, detail: emptyCategories.length ? "These category pages have no live products yet (thin pages)." : "Every category has live products.", examples: emptyCategories.slice(0, 8).map((category) => ({ name: category.name, href: `/categories/${category.slug}` })) });
  return checks;
}
