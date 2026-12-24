import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getLocale, getT } from "@/lib/i18n/server";
import { categoryLabel } from "@/lib/i18n/categories";
import { SubcategoryManager, type ManagedSubcategory } from "./SubcategoryManager";
import { CategoryNameEditor, NewCategoryForm } from "./CategoryEditor";
import { STANDARD_CATEGORY_SLUGS } from "@/lib/subcategories";
import "../dropbazar/dropbazar.css";

export const dynamic = "force-dynamic";

/** Admin → Products & Fulfillment → Categories: main categories and their subcategories (Admin and Sub-Admin). */
export default async function AdminCategoriesPage() {
  const [t, locale] = await Promise.all([getT(), getLocale(), requireAdmin()]);
  const categories = await prisma.category.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true, name: true, nameBn: true, slug: true, isFeatured: true,
      _count: { select: { products: true } },
      subcategories: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, nameBn: true, slug: true, isActive: true, _count: { select: { products: true } } } }
    }
  });
  // Miscellaneous is always listed last.
  categories.sort((a, b) => Number(a.slug === "miscellaneous") - Number(b.slug === "miscellaneous"));
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Products & Fulfillment")}</span>
    <h1>{t("Categories")}</h1>
    <PortalNavigation type="admin" />
    <p className="subpage-lead">{t("Main categories and their subcategories. Products can be placed in a subcategory when you edit them; products without one stay in their main category.")} <Link href="/admin/homepage" style={{ color: "var(--primary-dark)", fontWeight: 700 }}>{t("Featured categories are set in Homepage management.")}</Link></p>
    <div className="dbz subcat-admin">
      <section className="dbz-card subcat-card"><h2 style={{ margin: "0 0 10px", fontSize: 18 }}>{t("Add main category")}</h2><NewCategoryForm /></section>
      {categories.map((category) => <section className="dbz-card subcat-card" key={category.id}>
        <header className="subcat-card-head">
          <div><h2>{categoryLabel(category.slug, category.name, locale, category.nameBn)}</h2><small>{t.num(category._count.products)} {t("products")} · /categories/{category.slug}</small></div>
          <Link className="dbz-btn" href={`/categories/${category.slug}`} target="_blank">{t("View in store")}</Link>
        </header>
        <CategoryNameEditor id={category.id} name={category.name} nameBn={category.nameBn ?? ""} englishLocked={STANDARD_CATEGORY_SLUGS.includes(category.slug)} />
        <SubcategoryManager categoryId={category.id} initial={category.subcategories.map((sub): ManagedSubcategory => ({ id: sub.id, name: sub.name, nameBn: sub.nameBn ?? "", slug: sub.slug, isActive: sub.isActive, products: sub._count.products }))} />
      </section>)}
    </div>
  </main>;
}
