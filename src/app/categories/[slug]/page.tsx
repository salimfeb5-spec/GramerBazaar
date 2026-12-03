import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/JsonLd";
import { SearchCatalog } from "@/components/SearchCatalog";
import { categories as demoCategories, productPath } from "@/lib/catalog";
import { getCatalogProducts } from "@/lib/catalog-server";
import { prisma } from "@/lib/prisma";
import { absoluteUrl, breadcrumbLd, pageMetadata, siteName, snippet } from "@/lib/seo";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

type CategoryRouteProps = { params: Promise<{ slug: string }> };

async function findCategory(slug: string) {
  if (process.env.DATABASE_URL) {
    return prisma.category.findUnique({ where: { slug }, select: { name: true, slug: true } });
  }
  const demo = demoCategories.find((item) => item.slug === slug);
  return demo ? { name: demo.name, slug: demo.slug } : null;
}

async function baseGenerateMetadata({ params }: CategoryRouteProps): Promise<Metadata> {
  const { slug } = await params;
  const category = await findCategory(slug);
  if (!category) return { title: "Category not found", robots: { index: false, follow: false } };
  return pageMetadata({
    title: `${category.name} - Shop ${category.name} Online in Bangladesh`,
    description: snippet(`Shop ${category.name.toLowerCase()} from trusted sellers across Bangladesh. Compare products and buy with cash on delivery on ${siteName}.`),
    path: `/categories/${category.slug}`
  });
}

export async function generateMetadata(props: CategoryRouteProps): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata(await baseGenerateMetadata(props), createTranslator(locale), locale);
}

export default async function CategoryPage({ params }: CategoryRouteProps) {
  const t = await getT();
  const { slug } = await params;
  const category = await findCategory(slug);
  if (!category) notFound();
  const products = await getCatalogProducts();
  const inCategory = products.filter((product) => product.category === category.name);
  const path = `/categories/${category.slug}`;
  const schema = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: `${category.name} on ${siteName}`,
    url: absoluteUrl(path),
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: inCategory.length,
      itemListElement: inCategory.slice(0, 24).map((product, index) => ({ "@type": "ListItem", position: index + 1, url: absoluteUrl(productPath(product)), name: product.name }))
    }
  };
  return <main className="subpage">
    <JsonLd data={[schema, breadcrumbLd([{ name: "Home", path: "/" }, { name: category.name, path }])]} />
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Shop by category")}</span>
    <h1>{category.name}</h1>
    <p className="subpage-lead">{t("Browse")}{" "}{category.name.toLowerCase()}{" "}{t("from trusted sellers across Bangladesh.")}</p>
    <div style={{ marginTop: 25 }}>
      <SearchCatalog initialCategory={category.slug} products={products} />
    </div>
  </main>;
}
