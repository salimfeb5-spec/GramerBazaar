"use client";

import { useMemo, useState } from "react";
import { ProductCard } from "@/components/ProductCard";
import { categories, type Product } from "@/lib/catalog";
import { useI18n } from "@/components/I18nProvider";
import { categoryNameLabel } from "@/lib/i18n/categories";

export function SearchCatalog({ initialQuery = "", initialCategory = "", products }: { initialQuery?: string; initialCategory?: string; products: Product[] }) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState(() => categories.find((item) => item.slug === initialCategory)?.name ?? "All");

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return products.filter((product) => {
      const matchesQuery = !needle || [product.name, product.category, product.description].some((value) => value.toLowerCase().includes(needle));
      return matchesQuery && (category === "All" || product.category === category);
    });
  }, [query, category, products]);

  return (
    <>
      <div className="form-field" style={{ maxWidth: 430 }}>
        <label htmlFor="catalog-search">{t("Search the Bazaar")}</label>
        <input id="catalog-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("Try artisan, silk, or home...")} />
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "15px 0 23px" }}>
        {["All", ...categories.map((item) => item.name)].map((item) => (
          <button key={item} className={category === item ? "button-primary" : "button-light"} style={{ padding: "9px 13px", fontSize: 10 }} onClick={() => setCategory(item)}>{item === "All" ? t("All") : categoryNameLabel(item, locale)}</button>
        ))}
      </div>
      <p className="subpage-lead" style={{ marginBottom: 17 }}>{t.num(visible.length)}{" "}{t("finds to explore")}</p>
      <div className="product-grid">
        {visible.length ? visible.map((product) => <ProductCard key={product.id} product={product} />) : <div className="empty-state">{t("No finds match that search yet. Try another word or category.")}</div>}
      </div>
    </>
  );
}
