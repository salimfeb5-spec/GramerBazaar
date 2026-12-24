"use client";

import { useMemo, useState } from "react";
import { ProductCard } from "@/components/ProductCard";
import { categories as standardCategories, type Product } from "@/lib/catalog";
import { useI18n } from "@/components/I18nProvider";
import { categoryLabel } from "@/lib/i18n/categories";
import { subcategoryLabel } from "@/lib/subcategories";

/** Active subcategory chip data (see getStorefrontSubcategories). */
export type CatalogSubcategory = { slug: string; name: string; nameBn: string | null; category: string };

/** Main categories for the chips (from the database; the standard list when there is none). */
export type CatalogCategory = { name: string; slug: string; nameBn?: string | null };

export function SearchCatalog({ initialQuery = "", initialCategory = "", initialSubcategory = "", subcategories = [], categories = standardCategories, products }: { initialQuery?: string; initialCategory?: string; initialSubcategory?: string; subcategories?: CatalogSubcategory[]; categories?: CatalogCategory[]; products: Product[] }) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState(() => categories.find((item) => item.slug === initialCategory)?.name ?? "All");
  const [subcategory, setSubcategory] = useState(() => subcategories.some((item) => item.slug === initialSubcategory && item.category === (categories.find((c) => c.slug === initialCategory)?.name ?? "")) ? initialSubcategory : "");
  // Subcategories of the selected main category (shown as a second row of chips).
  const labelOf = (name: string) => { const item = categories.find((entry) => entry.name === name); return item ? categoryLabel(item.slug, item.name, locale, item.nameBn) : name; };
  const subChips = category === "All" ? [] : subcategories.filter((item) => item.category === category);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return products.filter((product) => {
      const matchesQuery = !needle || [product.name, product.category, product.description].some((value) => value.toLowerCase().includes(needle));
      return matchesQuery && (category === "All" || product.category === category) && (!subcategory || product.subcategory === subcategory);
    });
  }, [query, category, subcategory, products]);

  // Keep ?sub= in the address so a subcategory view can be shared or reloaded.
  function chooseSubcategory(slug: string) {
    setSubcategory(slug);
    try {
      const url = new URL(window.location.href);
      if (slug) url.searchParams.set("sub", slug); else url.searchParams.delete("sub");
      window.history.replaceState(null, "", url);
    } catch { /* ignore */ }
  }

  return (
    <>
      <div className="form-field" style={{ maxWidth: 430 }}>
        <label htmlFor="catalog-search">{t("Search the Bazaar")}</label>
        <input id="catalog-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("Try artisan, silk, or home...")} />
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "15px 0 23px" }}>
        {["All", ...categories.map((item) => item.name)].map((item) => (
          <button key={item} className={category === item ? "button-primary" : "button-light"} style={{ padding: "9px 13px", fontSize: 10 }} onClick={() => { setCategory(item); chooseSubcategory(""); }}>{item === "All" ? t("All") : labelOf(item)}</button>
        ))}
      </div>
      {subChips.length ? <nav className="subcat-chips" aria-label={t("Subcategories")}>
        <button type="button" className={!subcategory ? "is-active" : undefined} aria-pressed={!subcategory} onClick={() => chooseSubcategory("")}>{t("All")} {labelOf(category)}</button>
        {subChips.map((item) => <button type="button" key={item.slug} className={subcategory === item.slug ? "is-active" : undefined} aria-pressed={subcategory === item.slug} onClick={() => chooseSubcategory(item.slug)}>{subcategoryLabel(item, locale)}</button>)}
      </nav> : null}
      <p className="subpage-lead" style={{ marginBottom: 17 }}>{t.num(visible.length)}{" "}{t("finds to explore")}</p>
      <div className="product-grid">
        {visible.length ? visible.map((product) => <ProductCard key={product.id} product={product} />) : <div className="empty-state">{t("No finds match that search yet. Try another word or category.")}</div>}
      </div>
    </>
  );
}
