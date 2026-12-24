import { SearchCatalog } from "@/components/SearchCatalog";
import { getCatalogProducts, getStorefrontCategories, getStorefrontSubcategories } from "@/lib/catalog-server";
import type { Metadata } from "next";
import { pageMetadata, siteName } from "@/lib/seo";
import { getT } from "@/lib/i18n/server";
import { localizeMetadata } from "@/lib/seo";
import { getLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

type SearchProps = { searchParams: Promise<{ q?: string; category?: string }> };

async function baseGenerateMetadata({ searchParams }: SearchProps): Promise<Metadata> {
  const { q, category } = await searchParams;
  // Search result pages are thin duplicates: keep them out of the index and point category filters to the real category page.
  if (category) return pageMetadata({ title: "Browse by category", description: `Browse products by category on ${siteName}.`, path: `/categories/${encodeURIComponent(category)}`, noindex: true });
  if (q) return pageMetadata({ title: `Search results for "${q.slice(0, 60)}"`, description: `Search results on ${siteName}.`, path: "/search", noindex: true });
  return pageMetadata({ title: "Search Products", description: `Search clothing, groceries, fashion, handmade crafts, electronics and more from trusted sellers across Bangladesh on ${siteName}.`, path: "/search" });
}

export async function generateMetadata(props: SearchProps): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata(await baseGenerateMetadata(props), createTranslator(locale), locale);
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string; category?: string; sub?: string }> }) {
  const t = await getT();
  const query = await searchParams;
  const [products, subcategories, categoryList] = await Promise.all([getCatalogProducts(), getStorefrontSubcategories(), getStorefrontCategories()]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Find your next favorite")}</span>
    <h1>{t("Explore the Bazaar")}</h1>
    <p className="subpage-lead">{t("Search thoughtfully chosen finds from makers, small shops, and local businesses.")}</p>
    <div style={{ marginTop: 25 }}>
      <SearchCatalog
        key={`${query.category ?? ""}:${query.q ?? ""}:${query.sub ?? ""}`}
        initialQuery={query.q ?? ""}
        initialCategory={query.category ?? ""}
        initialSubcategory={query.sub ?? ""}
        subcategories={subcategories}
        categories={categoryList}
        products={products}
      />
    </div>
  </main>;
}
