import { SearchCatalog } from "@/components/SearchCatalog";
import { getCatalogProducts } from "@/lib/catalog-server";
import type { Metadata } from "next";
import { pageMetadata, siteName } from "@/lib/seo";

type SearchProps = { searchParams: Promise<{ q?: string; category?: string }> };

export async function generateMetadata({ searchParams }: SearchProps): Promise<Metadata> {
  const { q, category } = await searchParams;
  // Search result pages are thin duplicates: keep them out of the index and point category filters to the real category page.
  if (category) return pageMetadata({ title: "Browse by category", description: `Browse products by category on ${siteName}.`, path: `/categories/${encodeURIComponent(category)}`, noindex: true });
  if (q) return pageMetadata({ title: `Search results for "${q.slice(0, 60)}"`, description: `Search results on ${siteName}.`, path: "/search", noindex: true });
  return pageMetadata({ title: "Search Products", description: `Search clothing, groceries, fashion, handmade crafts, electronics and more from trusted sellers across Bangladesh on ${siteName}.`, path: "/search" });
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string; category?: string }> }) {
  const query = await searchParams;
  const products = await getCatalogProducts();
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Find your next favorite</span>
    <h1>Explore the Bazaar</h1>
    <p className="subpage-lead">Search thoughtfully chosen finds from makers, small shops, and local businesses.</p>
    <div style={{ marginTop: 25 }}>
      <SearchCatalog
        key={`${query.category ?? ""}:${query.q ?? ""}`}
        initialQuery={query.q ?? ""}
        initialCategory={query.category ?? ""}
        products={products}
      />
    </div>
  </main>;
}
